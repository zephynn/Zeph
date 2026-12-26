import type { VercelRequest, VercelResponse } from "@vercel/node";
import { Redis } from "@upstash/redis";
import { del, issueSignedToken, put } from "@vercel/blob";
import { handleUploadPresigned, type HandleUploadPresignedBody } from "@vercel/blob/client";

/**
 * Everything password-gated for the portfolio, in one function (Vercel's Hobby
 * plan allows 12 per deployment and the site is at that limit):
 *
 *   POST application/octet-stream          Upload one image → { url }
 *   POST { type: "blob.generate-presigned-url", … }  Permission to upload one 3D
 *        model straight from the browser to Blob (models are too big to pass
 *        through a function). Sent by uploadPresigned() from @vercel/blob/client.
 *   POST { action: "save", project, isNew }  Create or update a group
 *   POST { action: "delete", slug }          Delete a group and its files
 *   POST { action: "order", order }          Set the order groups appear in
 *   POST { action: "commissions", value }    "open" | "closed"
 *
 * Self-contained on purpose (no local imports) — see the README.
 */

type PortfolioItem =
  | { type: "image"; url: string; thumb: string; width: number; height: number; caption: string }
  | { type: "model"; url: string; thumb: string; triangles: number; view: number[]; caption: string }
  | { type: "youtube"; videoId: string; caption: string };

interface Project {
  slug: string;
  title: string;
  description: string;
  detail: string;
  image: string; // cover; "" = use the first item
  url: string;
  items: PortfolioItem[];
  draft: boolean;
}

const HASH_KEY = "portfolio";
const SETTINGS_KEY = "portfolio-settings";
const SLUG_PATTERN = /^[a-z0-9-]{1,80}$/;
const MAX = { title: 80, description: 200, detail: 4000, url: 500, caption: 200, items: 60 };
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // Vercel rejects request bodies over 4.5 MB
const MAX_MODEL_BYTES = 15 * 1024 * 1024; // keep in sync with src/lib/uploads.ts
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60; // file names are unique, so files never change

const MAX_PASSWORD_ATTEMPTS = 10;
const LOCKOUT_SECONDS = 15 * 60;

/**
 * Null when the request carries the admin password, otherwise the error to
 * send. Every attempt is counted per IP *before* the password is compared (so
 * a parallel burst can't slip past the limit) and a correct one clears the
 * count. All admin endpoints share the same counter. Copied into each of them
 * on purpose — see "self-contained" in the README; keep the copies in sync.
 */
async function checkAdmin(req: VercelRequest): Promise<{ status: number; error: string } | null> {
  const adminPassword = process.env.REVIEWS_ADMIN_PASSWORD;
  if (!adminPassword) return { status: 500, error: "Admin password is not configured" };

  const header = req.headers.authorization;
  const provided = header?.startsWith("Bearer ") ? header.slice(7) : "";
  if (!provided) return { status: 401, error: "Incorrect password" };

  const { KV_REST_API_URL: url, KV_REST_API_TOKEN: token } = process.env;
  const redis = url && token ? new Redis({ url, token }) : null;
  const ip = (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() || "unknown";
  const key = `admin-attempts:${ip}`;

  let attempts = 0;
  try {
    if (redis) {
      attempts = await redis.incr(key);
      await redis.expire(key, LOCKOUT_SECONDS);
    }
  } catch {
    // Redis being down shouldn't lock the owner out; the password still applies.
  }
  if (attempts > MAX_PASSWORD_ATTEMPTS) {
    return { status: 429, error: "Too many wrong passwords. Wait 15 minutes and try again." };
  }
  if (provided !== adminPassword) return { status: 401, error: "Incorrect password" };

  await redis?.del(key).catch(() => 0);
  return null;
}

/** Trusts the file's own first bytes, never a client-supplied type (so no SVG/HTML gets hosted). */
function detectImage(b: Buffer): { ext: string; contentType: string } | null {
  if (b.length < 12) return null;
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: "png", contentType: "image/png" };
  }
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: "jpg", contentType: "image/jpeg" };
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
    return { ext: "webp", contentType: "image/webp" };
  }
  if (/^GIF8[79]a$/.test(b.toString("latin1", 0, 6))) return { ext: "gif", contentType: "image/gif" };
  return null;
}

const isString = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

function isHttpsUrl(v: unknown): v is string {
  if (!isString(v, MAX.url)) return false;
  try {
    return new URL(v).protocol === "https:";
  } catch {
    return false;
  }
}

const isSize = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 20000;

function parseItem(raw: unknown): PortfolioItem | null {
  const i = (raw ?? {}) as Record<string, unknown>;
  if (!isString(i.caption, MAX.caption)) return null;
  const caption = i.caption.trim();
  if (i.type === "youtube") {
    return typeof i.videoId === "string" && /^[A-Za-z0-9_-]{11}$/.test(i.videoId)
      ? { type: "youtube", videoId: i.videoId, caption }
      : null;
  }
  if (i.type === "image" && isHttpsUrl(i.url) && isHttpsUrl(i.thumb) && isSize(i.width) && isSize(i.height)) {
    return { type: "image", url: i.url, thumb: i.thumb, width: i.width, height: i.height, caption };
  }
  if (
    i.type === "model" &&
    isHttpsUrl(i.url) &&
    isHttpsUrl(i.thumb) &&
    typeof i.triangles === "number" &&
    Number.isInteger(i.triangles) &&
    i.triangles >= 0 &&
    // Where the camera starts: position x/y/z, then the point it looks at.
    Array.isArray(i.view) &&
    i.view.length === 6 &&
    i.view.every((n) => typeof n === "number" && Math.abs(n) <= 100)
  ) {
    return { type: "model", url: i.url, thumb: i.thumb, triangles: i.triangles, view: i.view, caption };
  }
  return null;
}

function parseStored(raw: unknown): Partial<Project> | null {
  try {
    return (typeof raw === "string" ? JSON.parse(raw) : raw) as Partial<Project> | null;
  } catch {
    return null;
  }
}

/** The files a group uses that live in our Blob store (never an external URL). */
function blobUrls(project: Partial<Project> | null): string[] {
  const urls = (project?.items ?? []).flatMap((i) => (i.type === "youtube" ? [] : [i.url, i.thumb]));
  if (project?.image) urls.push(project.image);
  return [...new Set(urls)].filter((u) => {
    try {
      const { hostname, pathname } = new URL(u);
      return hostname.endsWith(".public.blob.vercel-storage.com") && pathname.startsWith("/portfolio/");
    } catch {
      return false;
    }
  });
}

/** Best effort: a leftover file is harmless, so it never fails the request. */
async function deleteBlobs(urls: string[]) {
  if (urls.length === 0) return;
  try {
    await del(urls);
  } catch (error) {
    console.error("Could not delete unused portfolio files", error);
  }
}

/** Sends the error itself when there's no Blob store connected. */
function hasStorage(res: VercelResponse): boolean {
  if (process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID) return true;
  res.status(500).json({ error: "File storage isn't switched on yet. Create a public Blob store in Vercel, then redeploy." });
  return false;
}

async function allowModelUpload(req: VercelRequest, body: HandleUploadPresignedBody, res: VercelResponse) {
  if (!hasStorage(res)) return;
  try {
    const result = await handleUploadPresigned({
      body,
      request: req,
      // Only used to verify upload-finished callbacks, which this never asks for.
      webhookPublicKey: process.env.BLOB_WEBHOOK_PUBLIC_KEY ?? "unused",
      getSignedToken: async (pathname) => {
        if (!/^portfolio\/[0-9a-f-]{36}\.glb$/.test(pathname)) throw new Error("Unexpected upload path");
        return {
          token: await issueSignedToken({
            pathname,
            operations: ["put"],
            allowedContentTypes: ["model/gltf-binary"],
            maximumSizeInBytes: MAX_MODEL_BYTES,
            validUntil: Date.now() + 10 * 60 * 1000,
          }),
          urlOptions: { cacheControlMaxAge: ONE_YEAR_SECONDS },
        };
      },
    });
    res.status(200).json(result);
  } catch (error) {
    console.error("Could not authorise a model upload", error);
    res.status(502).json({ error: "File storage rejected the upload. Check the Blob store is public and connected." });
  }
}

async function upload(body: Buffer, res: VercelResponse) {
  if (!hasStorage(res)) return;
  if (body.length > MAX_UPLOAD_BYTES) {
    res.status(413).json({ error: "That image is over 4 MB" });
    return;
  }
  const image = detectImage(body);
  if (!image) {
    res.status(400).json({ error: "Only PNG, JPG, WebP and GIF images can be uploaded" });
    return;
  }
  try {
    const blob = await put(`portfolio/${crypto.randomUUID()}.${image.ext}`, body, {
      access: "public",
      contentType: image.contentType,
      cacheControlMaxAge: ONE_YEAR_SECONDS,
    });
    res.status(200).json({ url: blob.url });
  } catch (error) {
    console.error("Portfolio image upload failed", error);
    res.status(502).json({ error: "File storage rejected the upload. Check the Blob store is public and connected." });
  }
}

async function save(body: Record<string, unknown>, redis: Redis, res: VercelResponse) {
  const p = (body.project ?? {}) as Record<string, unknown>;
  const fail = (error: string) => void res.status(400).json({ error });

  if (typeof p.slug !== "string" || !SLUG_PATTERN.test(p.slug)) {
    return fail("The slug can only use lowercase letters, numbers and dashes");
  }
  if (!isString(p.title, MAX.title) || !p.title.trim()) return fail("Add a title (80 characters max)");
  if (!isString(p.description, MAX.description) || !isString(p.detail, MAX.detail)) return fail("The description is too long");
  if (p.url !== "" && !isHttpsUrl(p.url)) return fail("The external link must start with https://");
  if (p.image !== "" && !isHttpsUrl(p.image)) return fail("The cover image must be an https:// address");
  if (typeof p.draft !== "boolean") return fail("Invalid group");
  if (!Array.isArray(p.items) || p.items.length > MAX.items) return fail(`A group can hold up to ${MAX.items} items`);
  const items = p.items.map(parseItem);
  if (items.some((i) => i === null)) return fail("One of the images, videos or models isn't valid");

  const project: Project = {
    slug: p.slug,
    title: p.title.trim(),
    description: p.description.trim(),
    detail: p.detail.trim(),
    image: p.image as string,
    url: p.url as string,
    items: items as PortfolioItem[],
    draft: p.draft,
  };

  const previous = parseStored(await redis.hget<unknown>(HASH_KEY, project.slug));
  // Without this, reusing a slug would silently replace that group and delete its files.
  if (previous && body.isNew === true) {
    res.status(409).json({ error: "A group with that slug already exists. Edit that one or pick another slug." });
    return;
  }

  await redis.hset(HASH_KEY, { [project.slug]: JSON.stringify(project) });
  const kept = new Set(blobUrls(project));
  await deleteBlobs(blobUrls(previous).filter((u) => !kept.has(u)));
  res.status(200).json({ ok: true });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const denied = await checkAdmin(req);
  if (denied) {
    res.status(denied.status).json({ error: denied.error });
    return;
  }

  if (req.headers["content-type"]?.startsWith("application/octet-stream")) {
    await upload(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), res);
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = (typeof req.body === "string" ? JSON.parse(req.body) : req.body) ?? {};
  } catch {
    res.status(400).json({ error: "Invalid JSON" });
    return;
  }

  if (body.type === "blob.generate-presigned-url") {
    await allowModelUpload(req, body as unknown as HandleUploadPresignedBody, res);
    return;
  }

  const kvUrl = process.env.KV_REST_API_URL;
  const kvToken = process.env.KV_REST_API_TOKEN;
  if (!kvUrl || !kvToken) {
    res.status(500).json({ error: "Portfolio store is not configured" });
    return;
  }

  const redis = new Redis({ url: kvUrl, token: kvToken });
  try {
    if (body.action === "save") {
      await save(body, redis, res);
    } else if (body.action === "delete" && typeof body.slug === "string" && body.slug) {
      const previous = parseStored(await redis.hget<unknown>(HASH_KEY, body.slug));
      // Reviews tagged to this group are kept — they show as "General" in the feed.
      await redis.hdel(HASH_KEY, body.slug);
      await deleteBlobs(blobUrls(previous));
      res.status(200).json({ ok: true });
    } else if (
      body.action === "order" &&
      Array.isArray(body.order) &&
      body.order.length <= 500 &&
      body.order.every((s) => typeof s === "string" && s.length <= 100)
    ) {
      await redis.hset(SETTINGS_KEY, { order: JSON.stringify(body.order) });
      res.status(200).json({ ok: true });
    } else if (body.action === "commissions" && (body.value === "open" || body.value === "closed")) {
      await redis.hset(SETTINGS_KEY, { commissions: body.value });
      res.status(200).json({ ok: true });
    } else {
      res.status(400).json({ error: "Invalid request" });
    }
  } catch {
    res.status(500).json({ error: "Could not reach the portfolio store" });
  }
}
