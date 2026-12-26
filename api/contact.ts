import type { VercelRequest, VercelResponse } from "@vercel/node";
import { Redis } from "@upstash/redis";

const MAX = { name: 60, contact: 100, message: 1500 };
const COOLDOWN_SECONDS = 60;

/** Stops visitors hiding a link behind other text ("[free robux](https://…)") in the Discord message. */
const plain = (text: string) => text.trim().replace(/\[/g, "\\[");

/**
 * Public: the contact form. Forwards the message to a private Discord channel
 * through DISCORD_WEBHOOK_URL. Same abuse resistance as review submission: a
 * honeypot field and a per-IP cooldown.
 *
 * Self-contained on purpose (no local imports) — see the README.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = (typeof req.body === "string" ? JSON.parse(req.body) : req.body) ?? {};
  } catch {
    res.status(400).json({ error: "Invalid message" });
    return;
  }

  // Honeypot tripped: pretend success so bots don't learn they were caught.
  if (typeof body.website === "string" && body.website.trim() !== "") {
    res.status(200).json({ ok: true });
    return;
  }

  const { name, contact, message } = body;
  const isFilled = (v: unknown, max: number): v is string => typeof v === "string" && v.trim() !== "" && v.length <= max;
  if (!isFilled(name, MAX.name) || !isFilled(contact, MAX.contact) || !isFilled(message, MAX.message)) {
    res.status(400).json({ error: "Please fill in every field" });
    return;
  }

  const { DISCORD_WEBHOOK_URL: webhookUrl, KV_REST_API_URL: kvUrl, KV_REST_API_TOKEN: kvToken } = process.env;
  if (!webhookUrl || !kvUrl || !kvToken) {
    res.status(503).json({ error: "The form isn't available right now. Please message me on Discord instead." });
    return;
  }

  const redis = new Redis({ url: kvUrl, token: kvToken });
  const ip = (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() || "unknown";
  const cooldownKey = `contact-ratelimit:${ip}`;

  try {
    const allowed = await redis.set(cooldownKey, "1", { ex: COOLDOWN_SECONDS, nx: true });
    if (!allowed) {
      res.status(429).json({ error: "Please wait a minute before sending another message" });
      return;
    }

    const sent = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        allowed_mentions: { parse: [] }, // nobody can ping @everyone through the form
        embeds: [
          {
            title: "New message from your site",
            description: plain(message),
            fields: [
              { name: "Name", value: plain(name), inline: true },
              { name: "Reply to", value: plain(contact), inline: true },
            ],
            timestamp: new Date().toISOString(),
          },
        ],
      }),
    });
    if (!sent.ok) throw new Error(`Discord responded ${sent.status}`);
    res.status(200).json({ ok: true });
  } catch (error) {
    console.error("Contact message failed", error instanceof Error ? error.message : "unknown error");
    await redis.del(cooldownKey).catch(() => 0); // let them retry straight away
    res.status(502).json({ error: "Couldn't send that. Please try again, or message me on Discord." });
  }
}
