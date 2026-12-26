import type { VercelRequest, VercelResponse } from "@vercel/node";
import { Redis } from "@upstash/redis";

interface Review {
  id: string;
  projectId: string;
  name: string;
  rating: number;
  comment: string;
  status: "pending" | "approved";
  createdAt: number;
}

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

/** Approve or reject (delete) a pending review. Gated the same way as admin-data.ts. */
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

  const kvUrl = process.env.KV_REST_API_URL;
  const kvToken = process.env.KV_REST_API_TOKEN;
  if (!kvUrl || !kvToken) {
    res.status(500).json({ error: "Review store is not configured" });
    return;
  }

  const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body ?? {};
  const { id, action } = body as { id?: string; action?: "approve" | "reject" };

  if (typeof id !== "string" || !id || (action !== "approve" && action !== "reject")) {
    res.status(400).json({ error: "Invalid request" });
    return;
  }

  try {
    const redis = new Redis({ url: kvUrl, token: kvToken });

    if (action === "reject") {
      await redis.hdel("reviews", id);
      res.status(200).json({ ok: true });
      return;
    }

    const raw = await redis.hget<string>("reviews", id);
    if (!raw) {
      res.status(404).json({ error: "Review not found" });
      return;
    }

    const review: Review = typeof raw === "string" ? JSON.parse(raw) : (raw as unknown as Review);
    review.status = "approved";
    await redis.hset("reviews", { [id]: JSON.stringify(review) });

    res.status(200).json({ ok: true });
  } catch {
    res.status(500).json({ error: "Could not update review" });
  }
}
