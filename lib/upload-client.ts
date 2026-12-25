import { getCloudinarySignature } from "@/app/actions/upload";
import { getGuestCloudinarySignature } from "@/app/actions/nfc";
import { validateMediaFile } from "@/lib/media-validation";

const CHUNK_SIZE = 20 * 1024 * 1024; // 20 MB chunks for large videos

type CloudinarySignature = {
  signature: string;
  timestamp: number;
  folder: string;
  type: string;
  cloudName: string | undefined;
  apiKey: string | undefined;
};

type CloudinaryUploadResult = {
  secure_url: string;
  resource_type: string;
  bytes: number;
};

function createUploadId() {
  return `candyd-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function uploadSingleRequest(
  file: File,
  signatureData: CloudinarySignature
): Promise<CloudinaryUploadResult> {
  const { signature, timestamp, folder, type, cloudName, apiKey } = signatureData;
  const formData = new FormData();
  formData.append("file", file);
  formData.append("api_key", apiKey!);
  formData.append("timestamp", timestamp.toString());
  formData.append("signature", signature);
  formData.append("folder", folder);
  formData.append("type", type);

  const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/auto/upload`, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error?.message || "Upload failed");
  }

  return await response.json();
}

async function uploadChunked(
  file: File,
  signatureData: CloudinarySignature
): Promise<CloudinaryUploadResult> {
  const { signature, timestamp, folder, type, cloudName, apiKey } = signatureData;
  const uploadId = createUploadId();
  const totalSize = file.size;
  let start = 0;
  let lastResult: CloudinaryUploadResult | null = null;

  while (start < totalSize) {
    const end = Math.min(start + CHUNK_SIZE, totalSize);
    const chunk = file.slice(start, end);
    const formData = new FormData();
    formData.append("file", chunk, file.name);
    formData.append("api_key", apiKey!);
    formData.append("timestamp", timestamp.toString());
    formData.append("signature", signature);
    formData.append("folder", folder);
    formData.append("type", type);

    const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/auto/upload`, {
      method: "POST",
      headers: {
        "X-Unique-Upload-Id": uploadId,
        "Content-Range": `bytes ${start}-${end - 1}/${totalSize}`,
      },
      body: formData,
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error?.message || "Chunked video upload failed");
    }

    lastResult = await response.json();
    start = end;
  }

  if (!lastResult) {
    throw new Error("Upload did not return a result");
  }

  return lastResult;
}

export async function uploadMedia(
  file: File,
  options?: { guestToken?: string }
): Promise<CloudinaryUploadResult> {
  // Some mobile browsers leave file.type blank for valid videos.
  // Only block when a MIME type is present and unsupported.
  if (file.type) {
    const validation = validateMediaFile(file);
    if (!validation.valid) {
      throw new Error(validation.error);
    }
  } else if (file.size <= 0) {
    throw new Error("The selected file is empty");
  }

  const signatureData = options?.guestToken
    ? await getGuestCloudinarySignature(options.guestToken)
    : await getCloudinarySignature();

  if (!signatureData || !signatureData.cloudName || !signatureData.apiKey) {
    throw new Error("Upload authorization failed");
  }

  if (file.size > CHUNK_SIZE) {
    return uploadChunked(file, signatureData);
  }

  return uploadSingleRequest(file, signatureData);
}
