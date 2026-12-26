import "./admin.css";
import { hasPassword, setPassword } from "./admin/api";
import { initMedia } from "./admin/media";
import { initPortfolio } from "./admin/portfolio";
import { initReviews } from "./admin/reviews";
import { byId } from "./admin/ui";

const TABS = ["portfolio", "reviews", "media"] as const;
type Tab = (typeof TABS)[number];

const loginForm = byId<HTMLFormElement>("login");
const loginStatus = byId("login-status");
const loginBtn = loginForm.querySelector<HTMLButtonElement>("button")!;
const tabLink = (tab: Tab) => byId<HTMLAnchorElement>(`tab-${tab}`);

const portfolio = initPortfolio();
const reviews = initReviews((slug) => portfolio.projects().find((p) => p.slug === slug)?.title ?? slug);
const media = initMedia();

// --- Tabs. The address (#portfolio/weapon-models) decides what's showing, so
// refresh and the back button both work. ---

function route() {
  const [name, target] = location.hash.slice(1).split("/");
  const tab = TABS.find((t) => t === name) ?? "portfolio";
  if (tab === "portfolio" && !portfolio.show(target || null)) {
    history.pushState(null, "", `#portfolio/${portfolio.current()}`); // staying put
    return;
  }
  for (const t of TABS) {
    byId(`panel-${t}`).hidden = t !== tab;
    if (t === tab) tabLink(t).setAttribute("aria-current", "page");
    else tabLink(t).removeAttribute("aria-current");
  }
  // From another tab, "Portfolio" goes back to the group you were editing.
  const editing = portfolio.current();
  tabLink("portfolio").href = tab !== "portfolio" && editing ? `#portfolio/${editing}` : "#portfolio";
}

// --- Login ---

async function start() {
  loginBtn.disabled = true;
  loginStatus.textContent = "Checking…";
  const failed = await reviews.refresh();
  loginBtn.disabled = false;
  if (failed) {
    loginStatus.textContent = failed.error;
    loginForm.hidden = false;
    if (failed.status === 401) setPassword("");
    loginForm.querySelector("input")!.focus();
    return;
  }
  await Promise.all([portfolio.refresh(), media.refresh()]);
  reviews.render(); // again, now that group titles are known
  loginForm.hidden = true;
  byId("app").hidden = false;
  route();
  window.addEventListener("hashchange", route);
}

loginForm.addEventListener("submit", (event) => {
  event.preventDefault();
  setPassword(String(new FormData(loginForm).get("password") ?? ""));
  void start();
});

byId("log-out").addEventListener("click", () => {
  setPassword("");
  location.reload(); // warns first if something isn't saved
});

if (hasPassword()) void start();
else loginForm.hidden = false;

// --- Easter egg: click the title 5 times fast ---

let titleClicks: number[] = [];
const titleEl = byId("admin-title");
titleEl.addEventListener("click", () => {
  const now = Date.now();
  titleClicks = [...titleClicks.filter((t) => now - t < 1500), now];
  if (titleClicks.length < 5) return;
  titleClicks = [];
  titleEl.textContent = "okay okay we get it 😅";
  window.setTimeout(() => (titleEl.textContent = "zephyn admin"), 1800);
});
