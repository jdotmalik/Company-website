import nodemailer from "nodemailer";
import { onboardingRecipient, requireEnv } from "./env.js";
import { DOCUMENTS, type OnboardingSubmission } from "../../src/lib/onboarding/schema.js";

export interface EmailDocument {
  label: string;
  /** The employee's own filename — shown as text only, never used as an attachment name. */
  displayName: string;
  url: string;
  /** Server-built attachment name (trusted label + verified extension). */
  filename: string;
  content?: Buffer; // present when the file is attached
}

const escapeHtml = (v: string): string =>
  v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

const safeFilename = (v: string): string => v.replace(/[^\w.\- ]+/g, "_").slice(0, 120);

function transport() {
  const port = Number(process.env.SMTP_PORT || 465);
  return nodemailer.createTransport({
    host: requireEnv("SMTP_HOST"),
    port,
    secure: port === 465,
    auth: { user: requireEnv("SMTP_USER"), pass: requireEnv("SMTP_PASSWORD") },
  });
}

function renderHtml(s: OnboardingSubmission, documents: EmailDocument[]): string {
  const row = (label: string, value: string) =>
    `<tr><td style="padding:6px 12px 6px 0;color:#6b7280;vertical-align:top;white-space:nowrap">${escapeHtml(label)}</td>` +
    `<td style="padding:6px 0;color:#111827">${escapeHtml(value)}</td></tr>`;
  const docs = DOCUMENTS.map((spec) => {
    const d = documents.find((doc) => doc.label === spec.label);
    if (!d) return `<li style="margin:4px 0;color:#9ca3af">${escapeHtml(spec.label)}: not uploaded</li>`;
    return (
      `<li style="margin:4px 0">${escapeHtml(d.label)}: <a href="${escapeHtml(d.url)}">${escapeHtml(d.displayName)}</a>` +
      `${d.content ? " (attached)" : ""}</li>`
    );
  }).join("");
  return `
  <div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;max-width:640px">
    <h2 style="color:#2d68ff;margin:0 0 4px">New employee onboarding</h2>
    <p style="color:#6b7280;margin:0 0 16px">${escapeHtml(s.fullName)} has completed the onboarding form. The full record is in the attached PDF.</p>
    <table style="border-collapse:collapse">
      ${row("Name", s.fullName)}
      ${row("Job title", s.jobTitle || "Not provided")}
      ${row("Joining date", s.joiningDate || "Not provided")}
      ${row("Phone (WhatsApp)", s.phone)}
      ${row("Email", s.email)}
    </table>
    <h3 style="margin:20px 0 6px">Documents</h3>
    <ul style="padding-left:18px;margin:0">${docs}</ul>
    <p style="color:#9ca3af;font-size:12px;margin-top:20px">Document links are private signed links. Do not forward this email outside HR.</p>
  </div>`;
}

export async function sendOnboardingEmail(
  s: OnboardingSubmission,
  pdf: Uint8Array,
  documents: EmailDocument[],
): Promise<void> {
  const user = requireEnv("SMTP_USER");
  const from = process.env.SMTP_FROM?.trim() || `Tech Trailblazers Tribe <${user}>`;
  await transport().sendMail({
    from,
    to: onboardingRecipient(),
    replyTo: s.email,
    subject: `New employee onboarding: ${s.fullName}${s.jobTitle ? ` (${s.jobTitle})` : ""}`,
    html: renderHtml(s, documents),
    attachments: [
      { filename: safeFilename(`Onboarding - ${s.fullName}.pdf`), content: Buffer.from(pdf), contentType: "application/pdf" },
      ...documents
        .filter((d) => d.content)
        .map((d) => ({ filename: safeFilename(d.filename), content: d.content as Buffer })),
    ],
  });
}
