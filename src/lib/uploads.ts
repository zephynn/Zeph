// Uploads for /admin. Images are shrunk in the browser first: a full-size
// version for the viewer and a small one for grids. Keeps pages fast, storage
// small, and every request under Vercel's 4.5 MB body limit. 3D models are too
// big for that limit, so they go straight from the browser to Blob storage.

const FULL_MAX_PX = 2000;
const THUMB_MAX_PX = 720;
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
export const MAX_MODEL_BYTES = 15 * 1024 * 1024; // keep in sync with api/portfolio/admin.ts

export interface UploadedImage {
  url: string;
  thumb: string;
  width: number;
  height: number;
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

function hasTransparency(canvas: HTMLCanvasElement): boolean {
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}

async function resize(source: ImageBitmap, maxPx: number, quality: number): Promise<{ blob: Blob; width: number; height: number }> {
  const scale = Math.min(1, maxPx / Math.max(source.width, source.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);

  // Safari can't write WebP and silently returns a PNG instead. JPEG is far
  // smaller, so use that unless the image really needs transparency.
  let blob = await toBlob(canvas, "image/webp", quality);
  if (blob && blob.type !== "image/webp" && !hasTransparency(canvas)) blob = await toBlob(canvas, "image/jpeg", quality);
  if (!blob) throw new Error("couldn't be processed");
  return { blob, width: canvas.width, height: canvas.height };
}

async function send(blob: Blob, headers: Record<string, string>): Promise<string> {
  if (blob.size > MAX_UPLOAD_BYTES) throw new Error("is still over 4 MB after shrinking");
  const res = await fetch("/api/portfolio/admin", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/octet-stream" },
    body: blob,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || typeof data.url !== "string") throw new Error(data.error ?? "couldn't be uploaded");
  return data.url;
}

export async function uploadImage(file: File, headers: Record<string, string>): Promise<UploadedImage> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("isn't an image this browser can read");
  });
  try {
    const full = await resize(bitmap, FULL_MAX_PX, 0.88);
    const thumb = await resize(bitmap, THUMB_MAX_PX, 0.8);
    // GIFs go up untouched, because redrawing one would lose its animation.
    const url = await send(file.type === "image/gif" ? file : full.blob, headers);
    return { url, thumb: await send(thumb.blob, headers), width: full.width, height: full.height };
  } finally {
    bitmap.close();
  }
}

/** A small version of an already-drawn picture (a model's thumbnail). */
export async function uploadThumb(blob: Blob, headers: Record<string, string>): Promise<string> {
  const bitmap = await createImageBitmap(blob);
  try {
    return await send((await resize(bitmap, THUMB_MAX_PX, 0.85)).blob, headers);
  } finally {
    bitmap.close();
  }
}

export async function uploadModel(file: File, headers: Record<string, string>, onProgress: (percent: number) => void): Promise<string> {
  const { uploadPresigned } = await import("@vercel/blob/client");
  try {
    const { url } = await uploadPresigned(`portfolio/${crypto.randomUUID()}.glb`, file, {
      access: "public",
      contentType: "model/gltf-binary",
      handleUploadUrl: "/api/portfolio/admin",
      headers,
      onUploadProgress: ({ percentage }) => onProgress(Math.round(percentage)),
    });
    return url;
  } catch (error) {
    console.error(error);
    throw new Error("couldn't be uploaded. Check the Blob store in Vercel is public and connected");
  }
}
