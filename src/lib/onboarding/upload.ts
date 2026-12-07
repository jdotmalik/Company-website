import { documentSpec, fileExtension, type DocumentKey, type UploadedDocument } from "./schema";

interface ApiResponse<T> {
  success: boolean;
  data: T | null;
  error: string | null;
}

interface SignedUpload {
  uploadUrl: string;
  fields: Record<string, string>;
  maxBytes: number;
}

export async function postJson<T>(url: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new Error("Network error. Check your internet connection and try again.");
  }
  const payload = (await res.json().catch(() => null)) as ApiResponse<T> | null;
  if (!res.ok || !payload?.success || payload.data === null) {
    throw new Error(payload?.error || `Request failed (${res.status}). Please try again.`);
  }
  return payload.data;
}

/** Returns an error message for a file that breaks the document's rules, or null if it is fine. */
export function validateFile(key: DocumentKey, file: File): string | null {
  const spec = documentSpec(key);
  if (!spec.extensions.includes(fileExtension(file.name))) {
    return `Please upload a ${spec.extensions.map((e) => e.toUpperCase()).join(", ")} file.`;
  }
  if (file.size > spec.maxBytes) return `File is too large. Maximum size is ${spec.maxBytes / 1024 / 1024} MB.`;
  if (file.size === 0) return "This file is empty.";
  return null;
}

function sendWithProgress(url: string, form: FormData, onProgress: (pct: number) => void): Promise<{ public_id: string; bytes: number }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve(JSON.parse(xhr.responseText));
      const detail = (() => {
        try {
          return JSON.parse(xhr.responseText)?.error?.message as string | undefined;
        } catch {
          return undefined;
        }
      })();
      console.error("[onboarding] Cloudinary upload failed", xhr.status, detail);
      reject(
        new Error(
          xhr.status === 401 || xhr.status === 403
            ? "Uploads are temporarily unavailable on our side. Please contact HR."
            : "Upload failed. Please try again.",
        ),
      );
    };
    xhr.onerror = () => reject(new Error("Upload failed. Check your connection and try again."));
    xhr.send(form);
  });
}

export async function uploadDocument(
  submissionId: string,
  key: DocumentKey,
  file: File,
  onProgress: (pct: number) => void,
): Promise<UploadedDocument> {
  const signed = await postJson<SignedUpload>("/api/onboarding/sign", {
    submissionId,
    documentKey: key,
    extension: fileExtension(file.name),
  });
  const form = new FormData();
  Object.entries(signed.fields).forEach(([k, v]) => form.append(k, v));
  form.append("file", file);
  const result = await sendWithProgress(signed.uploadUrl, form, onProgress);
  return { publicId: result.public_id, originalName: file.name, bytes: result.bytes };
}
