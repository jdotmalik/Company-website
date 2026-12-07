import { deleteStoredFile, findStoredFile, signedDownloadUrl } from "../_lib/cloudinary.js";
import { markEmailResult, saveSubmission, withinRateLimit, type StoredDocument } from "../_lib/db.js";
import { sendOnboardingEmail, type EmailDocument } from "../_lib/email.js";
import { HttpError, clientIp, ok, readJson, toErrorResponse } from "../_lib/http.js";
import { buildOnboardingPdf } from "../_lib/pdf.js";
import {
  DOCUMENTS,
  HONEYPOT_FIELD,
  documentPublicId,
  fileExtension,
  onboardingSchema,
  type DocumentSpec,
  type OnboardingSubmission,
  type UploadedDocument,
} from "../../src/lib/onboarding/schema.js";

/** Attach originals only while the email (≈ +37% after base64) stays under Gmail's 25 MB cap. */
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const SUBMITS_PER_IP_PER_HOUR = 10;

interface VerifiedDocument extends StoredDocument {
  url: string;
  extension: string;
}

const reference = (id: string) => id.slice(0, 8).toUpperCase();

/** Confirms one uploaded document is in Cloudinary at exactly the expected path and within its size cap. */
async function verifyDocument(s: OnboardingSubmission, spec: DocumentSpec, upload: UploadedDocument): Promise<VerifiedDocument> {
  const ext = fileExtension(upload.publicId);
  if (!spec.extensions.includes(ext) || upload.publicId !== documentPublicId(s.submissionId, spec.key, ext)) {
    throw new HttpError(400, `${spec.label}: invalid upload, please upload it again`);
  }
  const stored = await findStoredFile(upload.publicId);
  if (!stored) throw new HttpError(400, `${spec.label}: upload not found, please upload it again`);
  if (stored.bytes > spec.maxBytes) {
    await deleteStoredFile(stored.publicId).catch((e) => console.error("[onboarding/submit] cleanup failed:", e));
    throw new HttpError(400, `${spec.label}: file is larger than ${spec.maxBytes / 1024 / 1024} MB, please upload a smaller one`);
  }
  return {
    key: spec.key,
    label: spec.label,
    publicId: stored.publicId,
    originalName: upload.originalName,
    bytes: stored.bytes,
    extension: ext,
    url: signedDownloadUrl(stored.publicId),
  };
}

async function withAttachments(s: OnboardingSubmission, docs: VerifiedDocument[]): Promise<EmailDocument[]> {
  const attach = docs.reduce((sum, d) => sum + d.bytes, 0) <= MAX_ATTACHMENT_BYTES;
  return Promise.all(
    docs.map(async (d) => {
      // Name attachments from trusted data only (label + verified extension), never the browser's filename.
      const entry: EmailDocument = {
        label: d.label,
        displayName: d.originalName,
        url: d.url,
        filename: `${s.fullName} - ${d.label}.${d.extension}`,
      };
      if (!attach) return entry;
      const res = await fetch(d.url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`Could not download ${d.publicId} for attachment (HTTP ${res.status})`);
      return { ...entry, content: Buffer.from(await res.arrayBuffer()) };
    }),
  );
}

async function emailHr(s: OnboardingSubmission, docs: VerifiedDocument[], pdf: Uint8Array): Promise<void> {
  try {
    await sendOnboardingEmail(s, pdf, await withAttachments(s, docs));
    await markEmailResult(s.submissionId, null);
  } catch (err) {
    // The record is already safe in the database and email_sent stays false, so a retry resends it.
    console.error("[onboarding/submit] email failed:", err);
    await markEmailResult(s.submissionId, err instanceof Error ? err.message : String(err)).catch((e) =>
      console.error("[onboarding/submit] could not record email failure:", e),
    );
  }
}

// POST /api/onboarding/submit — validates, stores, renders the PDF and emails HR.
export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await readJson(request)) as Record<string, unknown>;
    const trap = body?.[HONEYPOT_FIELD];
    if (typeof trap === "string" && trap.length > 0) return ok({ received: true, reference: "RECEIVED" }); // bot

    const submission = onboardingSchema.parse(body);
    if (!(await withinRateLimit(clientIp(request), "submit", SUBMITS_PER_IP_PER_HOUR))) {
      throw new HttpError(429, "Too many submissions from your connection. Please wait a while and try again.");
    }

    // Documents are optional: verify only the ones actually uploaded.
    const docs = await Promise.all(
      DOCUMENTS.flatMap((spec) => {
        const upload = submission.documents[spec.key];
        return upload ? [verifyDocument(submission, spec, upload)] : [];
      }),
    );
    const pdf = await buildOnboardingPdf({ submission, documents: docs, submittedAt: new Date() });
    const saved = await saveSubmission(
      submission,
      docs.map(({ url: _url, extension: _ext, ...stored }) => stored),
    );
    if (saved !== "already-emailed") await emailHr(submission, docs, pdf);

    return ok({ received: true, reference: reference(submission.submissionId) });
  } catch (err) {
    return toErrorResponse(err, "onboarding/submit");
  }
}
