// Shared by the /onboarding page (browser) and the /api/onboarding/* functions
// (server). Keep this file free of "@/" aliases and browser/Node-only APIs so
// both sides can import it.
import { z } from "zod";

export const MB = 1024 * 1024;

export const HONEYPOT_FIELD = "_hp_contact";

export type DocumentKey =
  | "idCardFront"
  | "idCardBack"
  | "resignationLetter"
  | "resume"
  | "educationCertificates"
  | "experienceCertificates"
  | "resignationAcceptance"
  | "payslip";

export interface DocumentSpec {
  key: DocumentKey;
  label: string;
  hint: string;
  maxBytes: number;
  extensions: readonly string[];
}

const ANY_DOC = ["pdf", "jpg", "jpeg", "png", "doc", "docx"] as const;
const PHOTO_OR_PDF = ["jpg", "jpeg", "png", "webp", "pdf"] as const;

export const DOCUMENTS: readonly DocumentSpec[] = [
  { key: "idCardFront", label: "CNIC (Front Side)", hint: "A clear photo or scan of the front of your ID card.", maxBytes: 5 * MB, extensions: PHOTO_OR_PDF },
  { key: "idCardBack", label: "CNIC (Back Side)", hint: "A clear photo or scan of the back of your ID card.", maxBytes: 5 * MB, extensions: PHOTO_OR_PDF },
  { key: "resignationLetter", label: "Resignation Letter from Last Company", hint: "The letter you submitted to your previous employer.", maxBytes: 10 * MB, extensions: ANY_DOC },
  { key: "resume", label: "Updated Resume", hint: "Your latest CV.", maxBytes: 10 * MB, extensions: ANY_DOC },
  { key: "educationCertificates", label: "All Educational Certificates", hint: "Scan them all into one PDF (e.g. with CamScanner).", maxBytes: 10 * MB, extensions: ["pdf"] },
  { key: "experienceCertificates", label: "All Experience Certificates", hint: "Combine them into one file.", maxBytes: 10 * MB, extensions: ANY_DOC },
  { key: "resignationAcceptance", label: "Acceptance of Resignation from Previous Company", hint: "Email or letter confirming your resignation was accepted.", maxBytes: 10 * MB, extensions: ANY_DOC },
  { key: "payslip", label: "Past Payslip (Most Recent)", hint: "Your most recent payslip.", maxBytes: 10 * MB, extensions: ANY_DOC },
] as const;

export const DOCUMENT_KEYS = DOCUMENTS.map((d) => d.key) as [DocumentKey, ...DocumentKey[]];

export const documentSpec = (key: DocumentKey): DocumentSpec =>
  DOCUMENTS.find((d) => d.key === key) as DocumentSpec;

export const fileExtension = (name: string): string =>
  (name.split(".").pop() ?? "").toLowerCase();

/** Cloudinary public_id for one document of one submission (raw files keep their extension). */
export const documentPublicId = (submissionId: string, key: DocumentKey, ext: string): string =>
  `onboarding/${submissionId}/${key}.${ext}`;

const text = (label: string, max = 120) =>
  z.string().trim().min(1, `${label} is required`).max(max, `${label} is too long`);

// Optional fields: an empty string means "not provided"; anything typed is still format-checked.
const optionalText = (label: string, max = 120) =>
  z.string().trim().max(max, `${label} is too long`).default("");

const optionalMatching = (re: RegExp, message: string, normalize: (v: string) => string = (v) => v.trim()) =>
  z
    .string()
    .default("")
    .transform(normalize)
    .refine((v) => v === "" || re.test(v), message);

/** True only for real calendar dates (rejects e.g. 2026-02-31). */
const isRealDate = (v: string): boolean => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
};

const normalizeIban = (v: string) => v.replace(/\s+/g, "").toUpperCase();

/** Page 1 is the only compulsory step. */
export const personalSchema = z.object({
  fullName: text("Name", 80),
  email: z.string().trim().email("Enter a valid email address").max(120),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9][0-9\s-]{8,16}$/, "Enter a valid WhatsApp number, e.g. 0300-1234567"),
  cnic: z.string().trim().regex(/^\d{5}-\d{7}-\d$/, "Use the format 12345-1234567-1"),
  currentCity: text("City", 60),
  address: text("Address", 300),
});

export const jobSchema = z.object({
  jobTitle: optionalText("Job title", 80),
  agreedSalary: optionalText("Agreed salary", 60),
  joiningDate: optionalMatching(/^\d{4}-\d{2}-\d{2}$/, "Pick a valid joining date").refine(
    (v) => v === "" || isRealDate(v),
    "Pick a valid joining date",
  ),
  bankName: optionalText("Bank name", 80),
  iban: optionalMatching(
    /^PK\d{2}[A-Z0-9]{4}\d{16}$/,
    "Enter a valid 24-character Pakistani IBAN, e.g. PK36SCBL0000001123456702",
    normalizeIban,
  ),
});

const reference = z.object({
  name: optionalText("Manager name", 80),
  jobTitle: optionalText("Job title", 80),
  contact: optionalText("Phone or email", 120),
});

const EMPTY_REFERENCE = { name: "", jobTitle: "", contact: "" };

export const referencesSchema = z.object({
  references: z.tuple([reference, reference]).default([EMPTY_REFERENCE, EMPTY_REFERENCE]),
});

export const uploadedDocumentSchema = z.object({
  publicId: z.string().min(1).max(200),
  originalName: z.string().trim().min(1).max(200),
  bytes: z.number().int().positive(),
});

export type UploadedDocument = z.infer<typeof uploadedDocumentSchema>;

/** Documents are optional for now: the employee may submit without uploading anything. */
export const documentsSchema = z.object({
  documents: z
    .object(
      Object.fromEntries(DOCUMENT_KEYS.map((k) => [k, uploadedDocumentSchema.optional()])) as Record<
        DocumentKey,
        z.ZodOptional<typeof uploadedDocumentSchema>
      >,
    )
    .default({}),
  confirmAccuracy: z.boolean().default(false),
});

/** True when a reference has any detail filled in. */
export const hasReference = (r: { name: string; jobTitle: string; contact: string }): boolean =>
  Boolean(r.name || r.jobTitle || r.contact);

export const onboardingSchema = personalSchema
  .merge(jobSchema)
  .merge(referencesSchema)
  .merge(documentsSchema)
  .extend({
    submissionId: z.string().uuid(),
    /** Honeypot: hidden from people; a non-semantic name so browser autofill leaves it alone. */
    [HONEYPOT_FIELD]: z.string().max(0).optional(),
  });

export type OnboardingSubmission = z.infer<typeof onboardingSchema>;

export const signRequestSchema = z.object({
  submissionId: z.string().uuid(),
  documentKey: z.enum(DOCUMENT_KEYS),
  extension: z.string().min(2).max(5),
});
