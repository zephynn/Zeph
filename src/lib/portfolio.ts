/** Camera position x/y/z, then the point it looks at (see lib/model-viewer.ts). */
export type ModelView = [number, number, number, number, number, number];

export type PortfolioItem =
  | { type: "image"; url: string; thumb: string; width: number; height: number; caption: string }
  | { type: "model"; url: string; thumb: string; triangles: number; view: ModelView; caption: string }
  | { type: "youtube"; videoId: string; caption: string };

/** One group on the portfolio, e.g. "Weapon Models" or a game. */
export interface Project {
  slug: string;
  title: string;
  description: string;
  detail: string;
  image: string; // cover; "" = use the first item
  url: string;
  items: PortfolioItem[];
  draft: boolean;
}

export interface Portfolio {
  projects: Project[];
  commissions: "open" | "closed" | null; // null = never set, so no badge
}

/** Null when it couldn't be loaded, so pages can tell "broken" from "empty". Headers are only needed to see drafts. */
export async function fetchPortfolio(headers?: Record<string, string>): Promise<Portfolio | null> {
  try {
    const res = await fetch("/api/portfolio/list", { headers });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data.projects) ? { projects: data.projects, commissions: data.commissions ?? null } : null;
  } catch {
    return null;
  }
}

export function itemThumb(item: PortfolioItem): string {
  return item.type === "youtube" ? `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg` : item.thumb;
}

export function coverOf(project: Project): string {
  return project.image || (project.items[0] ? itemThumb(project.items[0]) : "");
}

/** The video id from any normal YouTube link (watch, youtu.be, shorts, live, embed), or null. */
export function parseYoutubeId(input: string): string | null {
  const text = input.trim();
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, "");
  const parts = url.pathname.split("/").filter(Boolean);
  let id: string | null | undefined = null;
  if (host === "youtu.be") id = parts[0];
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    id = ["shorts", "live", "embed"].includes(parts[0]) ? parts[1] : url.searchParams.get("v");
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}
