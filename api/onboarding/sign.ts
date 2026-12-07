import { signUpload } from "../_lib/cloudinary.js";
import { submissionExists, withinRateLimit } from "../_lib/db.js";
import { HttpError, clientIp, ok, readJson, toErrorResponse } from "../_lib/http.js";
import { documentPublicId, documentSpec, signRequestSchema } from "../../src/lib/onboarding/schema.js";

/** Generous for one person (7 documents plus retries), tight for a script. */
const SIGNS_PER_IP_PER_HOUR = 60;

// POST /api/onboarding/sign — authorises the browser to upload ONE document
// straight to Cloudinary, so large files never pass through this function.
export async function POST(request: Request): Promise<Response> {
  try {
    const { submissionId, documentKey, extension } = signRequestSchema.parse(await readJson(request));
    const ext = extension.toLowerCase();
    const spec = documentSpec(documentKey);
    if (!spec.extensions.includes(ext)) {
      throw new HttpError(400, `${spec.label} must be one of: ${spec.extensions.join(", ").toUpperCase()}`);
    }
    if (!(await withinRateLimit(clientIp(request), "sign", SIGNS_PER_IP_PER_HOUR))) {
      throw new HttpError(429, "Too many uploads from your connection. Please wait a while and try again.");
    }
    // Once a form is submitted its files are final; nobody can swap them afterwards.
    if (await submissionExists(submissionId)) {
      throw new HttpError(409, "This form was already submitted. Reload the page to start a new one.");
    }
    return ok({ ...signUpload(documentPublicId(submissionId, documentKey, ext)), maxBytes: spec.maxBytes });
  } catch (err) {
    return toErrorResponse(err, "onboarding/sign");
  }
}
