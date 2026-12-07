import postgres from "postgres";
import { requireEnv } from "./env.js";
import { HONEYPOT_FIELD, type OnboardingSubmission } from "../../src/lib/onboarding/schema.js";

type Sql = ReturnType<typeof postgres>;

// Reused across warm invocations of the same serverless instance.
let sql: Sql | null = null;
let schemaReady: Promise<unknown> | null = null;

function client(): Sql {
  if (!sql) {
    sql = postgres(requireEnv("DATABASE_URL"), {
      max: 1,
      idle_timeout: 20,
      // Neon's free tier suspends when idle; waking it can take several seconds.
      connect_timeout: 30,
      // Poolers such as Neon/Supabase transaction mode reject prepared statements.
      prepare: false,
    });
  }
  return sql;
}

const TRANSIENT = new Set(["CONNECT_TIMEOUT", "ECONNRESET", "ETIMEDOUT", "CONNECTION_CLOSED", "CONNECTION_ENDED"]);

/** Retries once after a short pause when the database connection drops or is still waking up. */
async function withRetry<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (!TRANSIENT.has((err as { code?: string })?.code ?? "")) throw err;
    console.warn("[db] transient connection error, retrying once:", (err as { code?: string }).code);
    await new Promise((r) => setTimeout(r, 1500));
    return run();
  }
}

/** Creates the tables on first use (idempotent), so there is no migration step to run. */
async function db(): Promise<Sql> {
  return withRetry(ensureSchema);
}

async function ensureSchema(): Promise<Sql> {
  const conn = client();
  schemaReady ??= conn
    .begin(async (tx) => {
      await tx`
        create table if not exists onboarding_submissions (
          id uuid primary key,
          created_at timestamptz not null default now(),
          full_name text not null,
          email text not null,
          job_title text,
          joining_date date,
          details jsonb not null,
          documents jsonb not null,
          email_sent boolean not null default false,
          email_error text
        )`;
      await tx`
        create table if not exists onboarding_rate_events (
          ip text not null,
          action text not null,
          at timestamptz not null default now()
        )`;
      // Job title and joining date became optional; relax tables created before that (no-op afterwards).
      await tx`alter table onboarding_submissions alter column job_title drop not null`;
      await tx`alter table onboarding_submissions alter column joining_date drop not null`;
      await tx`create index if not exists onboarding_rate_events_lookup on onboarding_rate_events (ip, action, at)`;
    })
    .catch((err) => {
      schemaReady = null; // retry on the next request
      throw err;
    });
  await schemaReady;
  return conn;
}

/**
 * Records one attempt and reports whether this IP is still within `limit` attempts per hour.
 * Old events are pruned opportunistically.
 */
export async function withinRateLimit(ip: string, action: string, limit: number): Promise<boolean> {
  const conn = await db();
  const [{ count }] = await conn<{ count: number }[]>`
    select count(*)::int as count from onboarding_rate_events
    where ip = ${ip} and action = ${action} and at > now() - interval '1 hour'`;
  if (count >= limit) return false;
  await conn`insert into onboarding_rate_events (ip, action) values (${ip}, ${action})`;
  if (Math.random() < 0.02) await conn`delete from onboarding_rate_events where at < now() - interval '1 day'`;
  return true;
}

export async function submissionExists(id: string): Promise<boolean> {
  const conn = await db();
  const rows = await conn`select 1 from onboarding_submissions where id = ${id}`;
  return rows.length > 0;
}

export interface StoredDocument {
  key: string;
  label: string;
  publicId: string;
  originalName: string;
  bytes: number;
}

export type SaveResult = "created" | "pending-email" | "already-emailed";

/**
 * Inserts the submission. On a repeat of the same id, reports whether HR still needs
 * the email (e.g. the first attempt crashed after saving), so the caller can retry it.
 */
export async function saveSubmission(s: OnboardingSubmission, documents: StoredDocument[]): Promise<SaveResult> {
  const conn = await db();
  const { documents: _uploads, confirmAccuracy: _c, [HONEYPOT_FIELD]: _hp, submissionId, ...details } = s;
  const inserted = await conn`
    insert into onboarding_submissions (id, full_name, email, job_title, joining_date, details, documents)
    values (
      ${submissionId}, ${s.fullName}, ${s.email}, ${s.jobTitle || null}, ${s.joiningDate || null},
      ${conn.json(details as never)}, ${conn.json(documents as never)}
    )
    on conflict (id) do nothing
    returning id`;
  if (inserted.length > 0) return "created";
  const [existing] = await conn<{ email_sent: boolean }[]>`
    select email_sent from onboarding_submissions where id = ${submissionId}`;
  return existing?.email_sent ? "already-emailed" : "pending-email";
}

export async function markEmailResult(id: string, error: string | null): Promise<void> {
  const conn = await db();
  await conn`
    update onboarding_submissions
    set email_sent = ${error === null}, email_error = ${error}
    where id = ${id}`;
}
