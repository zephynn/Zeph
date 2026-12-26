// Shrinks images in the browser before upload: a full-size version for the
// viewer and a small one for grids. Keeps pages fast, storage small, and every
// request under Vercel's 4.5 MB body limit.

const FULL_MAX_PX = 2000;
const THUMB_MAX_PX = 720;
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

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
