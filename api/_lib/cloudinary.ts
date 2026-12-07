import cloudinaryPkg from "cloudinary";
import { requireEnv } from "./env.js";

const cloudinary = cloudinaryPkg.v2;

// Documents are stored as "raw" (original bytes, any format) with "authenticated"
// delivery, so they can only be opened through signed URLs we generate.
export const RESOURCE_TYPE = "raw";
export const DELIVERY_TYPE = "authenticated";

function configure() {
  cloudinary.config({
    cloud_name: requireEnv("CLOUDINARY_CLOUD_NAME"),
    api_key: requireEnv("CLOUDINARY_API_KEY"),
    api_secret: requireEnv("CLOUDINARY_API_SECRET"),
    secure: true,
  });
  return cloudinary;
}

export interface SignedUpload {
  uploadUrl: string;
  fields: Record<string, string>;
}

/** Signature that lets the browser upload one file directly to a fixed public_id. */
export function signUpload(publicId: string): SignedUpload {
  const cld = configure();
  const config = cld.config();
  const params = {
    public_id: publicId,
    timestamp: Math.round(Date.now() / 1000),
    type: DELIVERY_TYPE,
    overwrite: true,
  };
  const signature = cld.utils.api_sign_request(params, config.api_secret as string);
  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${config.cloud_name}/${RESOURCE_TYPE}/upload`,
    fields: {
      public_id: params.public_id,
      timestamp: String(params.timestamp),
      type: params.type,
      overwrite: "true",
      api_key: config.api_key as string,
      signature,
    },
  };
}

export interface StoredFile {
  publicId: string;
  bytes: number;
}

/**
 * Looks a file up via the Admin API; returns null when it does not exist.
 * (Normal delivery URLs can't be used: free Cloudinary plans refuse to deliver PDFs.
 * Abuse of the Admin API quota is limited by the per-IP rate limits on both endpoints.)
 */
export async function findStoredFile(publicId: string): Promise<StoredFile | null> {
  try {
    const res = await configure().api.resource(publicId, { resource_type: RESOURCE_TYPE, type: DELIVERY_TYPE });
    return { publicId: res.public_id, bytes: res.bytes };
  } catch (err: unknown) {
    if ((err as { error?: { http_code?: number } })?.error?.http_code === 404) return null;
    throw err;
  }
}

/** Removes a rejected upload so invalid or oversized files don't pile up. */
export async function deleteStoredFile(publicId: string): Promise<void> {
  await configure().uploader.destroy(publicId, { resource_type: RESOURCE_TYPE, type: DELIVERY_TYPE, invalidate: true });
}

/** HR's document links: valid for 10 years, i.e. effectively permanent. */
const LINK_LIFETIME_SECONDS = 10 * 365 * 24 * 60 * 60;

/**
 * Signed link that opens a stored document. Uses Cloudinary's download API rather than
 * delivery URLs, because free plans block PDF delivery but not API downloads.
 */
export function signedDownloadUrl(publicId: string): string {
  return configure().utils.private_download_url(publicId, "", {
    resource_type: RESOURCE_TYPE,
    type: DELIVERY_TYPE,
    expires_at: Math.floor(Date.now() / 1000) + LINK_LIFETIME_SECONDS,
  });
}
