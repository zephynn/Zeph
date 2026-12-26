# zephyn — link-in-bio portfolio

Frosted-glass link-in-bio site with live Discord presence, a live YouTube
subscriber count, a view counter, an admin-editable portfolio with
per-project detail pages, a moderated client review system, and a Media shelf of things I'm into.

## Stack

- Vite + TypeScript, no framework — 6 pages built as separate Vite entries
  (see `vite.config.ts`), not a single-page app
- `api/youtube.ts` — proxies YouTube Data API v3 so the API key never
  reaches the browser
- [Lanyard](https://github.com/Phineas/lanyard) WebSocket for real-time
  Discord presence (falls back to a single REST call for first paint)
- `api/views.ts` — increments a view counter, backed by Redis
- `api/reviews/*` — review submission (public, rate-limited + honeypot),
  public listing (approved only), and password-gated admin endpoints
- `api/portfolio/*` — public group listing, plus one password-gated endpoint for
  everything else (save, delete, reorder, commission status, image upload)
- `api/contact.ts` — contact form → a private Discord channel via a webhook
- Vercel Blob (public store) for uploaded portfolio images and 3D models (`.glb`,
  15 MB max, sent straight from the browser because functions cap bodies at 4.5 MB)
- three.js for the 3D model viewer, only downloaded when someone opens a model
- `api/media/*` — password-gated search/details proxy (TMDB, AniList, IGDB,
  iTunes) and the Media store (public read, password-gated save/delete)
- Upstash Redis (via Vercel's Marketplace integration) for the view counter,
  reviews (a hash: review id → JSON), portfolio groups (a hash: slug → JSON;
  order and commission status in `portfolio-settings`),
  and Media items (a hash `media`: `<type>-<sourceId>` → JSON)

Each `api/*.ts` function is deliberately self-contained (no shared local
imports between them) — only npm packages, even where that means a little
duplication (e.g. the Redis connection setup, or the admin password check).
An earlier version shared logic via `api/_lib/`, but Vercel's Node runtime
failed to resolve those relative imports at runtime (`ERR_MODULE_NOT_FOUND`),
taking down every function that imported from it — so the duplication here
is intentional, not an oversight.

**Vercel's Hobby plan allows 12 functions per deployment and there are exactly
12.** Adding another `api/*.ts` file means merging something first (as
`api/portfolio/admin.ts` does), or the deployment fails.

## Project structure

```
api/youtube.ts                 YouTube subscriber count proxy
api/views.ts                    View counter (Redis-backed)
api/reviews/submit.ts            Public: submit a review (honeypot + per-IP rate limit)
api/reviews/list.ts               Public: list approved reviews, optional ?projectId=
api/reviews/admin-data.ts          Password-gated: every review + read-only view count
api/reviews/moderate.ts              Password-gated: approve or reject a review
api/portfolio/list.ts                 Public: published groups + commission status
                                       (with the admin password: drafts too)
api/portfolio/admin.ts                 Password-gated: save, delete, reorder, commission
                                       status, image and model upload
api/contact.ts                          Public: contact form (honeypot + per-IP cooldown)
api/media/search.ts                      Password-gated: search TMDB / AniList / IGDB / iTunes, or
                                          fetch one result's full details (?id=)
api/media/items.ts                        GET public list (or one item, ?id=); POST (password)
                                          save or delete

src/config.ts                  Discord ID, YouTube channel ID, social links — edit this
src/lib/discord.ts               Lanyard WebSocket client
src/lib/youtube.ts                 Client-side polling wrapper around /api/youtube
src/lib/views.ts                     Client-side fetch wrapper around /api/views
src/lib/reviews.ts                    Client-side fetch/submit wrappers around /api/reviews/*
src/lib/portfolio.ts                   Portfolio types, fetch wrapper, YouTube link parsing
src/lib/uploads.ts                      Shrinks images in the browser, uploads images and models
src/lib/lightbox.ts                     Full-screen image/video/3D viewer
src/lib/model-viewer.ts                 Interactive .glb viewer (always load with import())
src/admin/*                             The tabs of /admin: portfolio, group-editor, pose-dialog
                                        (model thumbnail angle), reviews, media
src/lib/media.ts                        Media types, fetch wrappers, cover/stars/tilt helpers
src/lib/media-panel.ts                  The home page's Media panel (rows, flip card, song preview, #media hash)
src/lib/color.ts                         Avatar luminance sampling (light/dark text auto-switch)
src/lib/time.ts                            Local-time pill math
src/lib/animate.ts                           Count-up number animation

src/main.ts        + index.html        Main link-in-bio page
src/portfolio.ts   + portfolio.html     Portfolio grid + contact form (#contact)
src/project.ts     + project.html       One group: gallery, viewer, reviews
src/reviews.ts     + reviews.html       Global feed of all approved reviews
src/admin.ts       + admin.html         Password-gated: moderate reviews, manage portfolio
                                        projects, stats + CSV export. Not linked anywhere in
                                        the site nav — you just know the URL (/admin).
src/style.css                          Shared glassmorphism styling for the 5 public pages
src/admin.css                          /admin's own plain styling (no glass)
```

## Setup

1. Edit `src/config.ts`:
   - `roblox.url` — currently a placeholder, set it to your real profile URL
2. Copy `.env.example` to `.env` and fill in the values (YouTube API key,
   Redis, `REVIEWS_ADMIN_PASSWORD`).
3. Install dependencies:

   ```bash
   npm install
   ```
4. Once deployed, go to `/admin`, log in, and add your real projects under
   "Portfolio" — no code edit or redeploy needed for that part anymore.

## Local development

`npm run dev` only serves the static frontend — the `/api/*` routes won't
resolve without a server for them, and neither will the `/project/:slug`
clean URL rewrite (that's Vercel-specific static-file behavior `vite
preview`/`vite dev` don't replicate — locally you'd hit `/project.html`
directly instead). For full local testing, install the Vercel CLI and run:

```bash
npm install -g vercel
vercel dev
```

This reads `.env` and serves both the site and all API routes together on
one port.

Lanyard's presence data is fetched directly from the browser
(`api.lanyard.rest`), no key required — that part works with plain
`npm run dev` too.

## Deploying to Vercel

1. Push this repo to GitHub.
2. Import it in Vercel (vite is auto-detected; `api/` becomes serverless
   functions automatically, no extra config needed beyond `vercel.json`,
   which is already checked in for `cleanUrls` + the `/project/:slug` and `/media/:id` rewrite; with
   `cleanUrls` on, rewrite destinations must be the clean path, e.g. `/project`, not `/project.html`).
3. Add the Upstash integration from Vercel's Marketplace (Storage tab) —
   pick **Redis**, not QStash/Vector/Kafka if those show up too.
4. Set the env vars from `.env.example` in the Vercel project.
5. Create a **Blob** store (Storage tab) with **public** access and connect it to
   the project — portfolio images are stored there.
6. Create a Discord webhook and save its URL as `DISCORD_WEBHOOK_URL`.
7. Deploy, then add your portfolio groups at `/admin`.

## Reviews: abuse resistance and moderation

`api/reviews/submit.ts` and `api/contact.ts` are the public write endpoints on
the site, so both have some abuse resistance built in — a honeypot field (`website`, invisible
to real visitors, bots tend to fill in every field) and a 60-second per-IP
cooldown in Redis. Neither is bulletproof, but both cut down on trivial spam
without requiring visitor accounts.

Reviews land as `status: "pending"` and are invisible on the public site
(`api/reviews/list.ts` only ever returns `"approved"` ones) until you approve
them at `/admin`, gated by `REVIEWS_ADMIN_PASSWORD`. That's a shared-secret
gate suitable for a single-admin personal site. Ten wrong attempts lock that IP
out for 15 minutes, but still pick a real password.

A group's page only shows reviews once it has an approved one. To get the
first, use "Copy review link" in `/admin` (`/project/<slug>?review`), which opens
the form.

## The admin page (`/admin`)

Not linked anywhere in the site's visible nav — reach it by typing the URL.
Behind the same password gate as reviews:

- **Stats bar**: total/pending/approved review counts, average rating, total
  site views (a read-only Redis peek — it never calls the same `incr()` the
  public view counter uses, so loading admin doesn't inflate your own count),
  and a playful "vibe check" line that reacts to your average rating.
- **Portfolio management**: groups (e.g. "Weapon Models"), each holding uploaded
  images and YouTube videos with captions, a cover, an order and a draft switch,
  plus the Open/Closed commission badge. Images are shrunk to 2000px in the
  browser before upload, and deleted from storage when removed from a group.
  A group's `slug` is locked once saved (it's the review-tagging key and
  the URL segment), so only new groups get to pick one.
- **CSV export**: downloads every review (any status) as a `.csv`, client-side,
  no extra request.
- **A couple of just-for-fun touches**: a confetti burst when you approve a
  review, and clicking the page title 5 times fast triggers a small joke.
  Both respect `prefers-reduced-motion`.

## Media

A **Media** button under Socials on the home page opens a shelf of songs,
games, films, shows, anime and manga, one row per category. On screens
1200px and wider the main card slides left and the shelf sits beside it;
narrower screens get a full-screen sheet. `/#media` opens it directly (and
`/media` redirects there), and the browser back button closes it.

- Covers are tall (2:3) except songs, which are square. Hovering with a
  mouse tilts the cover slightly; phones just tap.
- Favourites get a small ★ on the cover and lead their row; everything
  else is newest first. Stars (whole, 1–5) are optional and hidden when
  unrated.
- Clicking a cover flips it: the card lifts out of its row, grows into the
  middle of the shelf while turning over, and shows the back. The back is
  about you, not the item: your stars and ★ Favourite, your note, "On my
  shelf since <month>", and a small link to the source. Its background is
  the item's own cover, blurred and darkened. Songs also get a play button
  for Apple's free 30-second preview, which stops when the card flips back.
  Esc, ✕ or clicking outside flips it back.
- There's no separate page per item; old `/media/<id>` links redirect to
  `/#media`.

### Adding things

In the **Media** section of `/admin`: pick a type, search, click the right
result (its full details are fetched at that moment), set a rating and
Favourite if you want, optionally write a note, save. Picking something
that's already on the shelf opens it for editing instead of duplicating it.

All the info is snapshotted into Redis when you save, so visitors never
trigger third-party API calls. Cover images are hotlinked from each
provider's CDN (`image.tmdb.org`, `s4.anilist.co`, `images.igdb.com`,
`*.mzstatic.com`); the save endpoint only accepts covers from those hosts,
and a dead image link falls back to a lettered tile. Editing an item keeps
its saved info as-is (re-add it to refresh the details).

Needs `TMDB_API_KEY`, `IGDB_CLIENT_ID` and `IGDB_CLIENT_SECRET` (see
`.env.example`); AniList and iTunes need no keys. The shelf and every
detail page carry TMDB's required attribution notice. Their guidelines
also ask for the TMDB logo, which isn't included yet.

Media uses two functions (`search.ts`, `items.ts`) rather than one per
action, to keep the deployment's function count down.

## Notes on the sandbox / dev-container testing

This project was built in a sandboxed cloud dev environment whose outbound
network policy only allow-lists a handful of hosts (npm, PyPI, Anthropic,
etc.) — several of the external APIs used here (Lanyard, sometimes Google's
APIs, Upstash) are blocked there with a proxy-level 403, before the request
ever reaches the real service. That's an environment restriction, not a bug
in the fetch code. Live behavior should be verified after deploying to
Vercel (or running locally outside a restricted sandbox), where outbound
requests aren't constrained the same way. The review and portfolio API
logic, the client-side rendering (including the XSS-safety of user-submitted
review text), and the full admin flow (stats, CSV export, confetti, the
portfolio add/edit/delete cycle) were all verified locally with mocked API
responses; the real Redis-backed flow and the `/project/:slug` clean-URL
rewrite need checking on an actual Vercel deployment.
