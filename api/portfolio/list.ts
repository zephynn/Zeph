import type { VercelRequest, VercelResponse } from "@vercel/node";
import { Redis } from "@upstash/redis";

/**
 * Public: every published group in display order, plus the commission status.
 * With the admin password (Authorization header) drafts are included too.
 *
 * Self-contained on purpose (no local imports) — see the README.
 */

interface Project {
  slug: string;
  title: string;
  description: string;
  detail: string;
  image: string;
  url: string;
  items: unknown[];
  draft: boolean;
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

/** The first models were saved with a triangle count, which shouldn't be public. */
function withoutTriangles(item: unknown): unknown {
  if (typeof item !== "object" || item === null) return item;
  const { triangles: _, ...rest } = item as Record<string, unknown>;
  return rest;
}

function parseProject(raw: unknown): Project | null {
  try {
    const p = (typeof raw === "string" ? JSON.parse(raw) : raw) as Partial<Project> | null;
    if (!p || typeof p.slug !== "string") return null;
    return {
      slug: p.slug,
      title: p.title ?? p.slug,
      description: p.description ?? "",
      detail: p.detail ?? "",
      image: p.image ?? "",
      url: p.url === "#" ? "" : (p.url ?? ""),
      // Projects saved before groups existed have neither of these.
      items: Array.isArray(p.items) ? p.items.map(withoutTriangles) : [],
      draft: p.draft === true,
    };
  } catch {
    return null;
  }
}

function parseOrder(raw: unknown): string[] {
  try {
    const order = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(order) ? order : [];
  } catch {
    return [];
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store");

  const isAdmin = req.headers.authorization !== undefined;
  if (isAdmin) {
    const denied = await checkAdmin(req);
    if (denied) {
      res.status(denied.status).json({ error: denied.error });
      return;
    }
  }

  const kvUrl = process.env.KV_REST_API_URL;
  const kvToken = process.env.KV_REST_API_TOKEN;
  if (!kvUrl || !kvToken) {
    res.status(500).json({ error: "Portfolio store is not configured" });
    return;
  }

  try {
    const redis = new Redis({ url: kvUrl, token: kvToken });
    const [all, settings] = await Promise.all([
      redis.hgetall<Record<string, unknown>>("portfolio"),
      redis.hgetall<Record<string, unknown>>("portfolio-settings"),
    ]);

    const order = parseOrder(settings?.order);
    // Groups that aren't in the saved order yet (just created) go last.
    const position = (slug: string) => (order.includes(slug) ? order.indexOf(slug) : order.length);
    const projects = Object.values(all ?? {})
      .map(parseProject)
      .filter((p): p is Project => p !== null && (isAdmin || !p.draft))
      .sort((a, b) => position(a.slug) - position(b.slug) || a.title.localeCompare(b.title));

    const commissions = settings?.commissions;
    res.status(200).json({
      projects,
      commissions: commissions === "open" || commissions === "closed" ? commissions : null,
    });
  } catch {
    res.status(500).json({ error: "Could not load the portfolio" });
  }
}
