import "./style.css";
import "./lib/liquidGlass";
import { config } from "./config";
import { coverOf, fetchPortfolio } from "./lib/portfolio";

document.getElementById("year")!.textContent = String(new Date().getFullYear());

const gridEl = document.getElementById("portfolio-grid")!;
const badgeEl = document.getElementById("commission-badge")!;
const contactIntroEl = document.getElementById("contact-intro")!;

const placeholderThumbIcon = `
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <rect x="3" y="4" width="18" height="16" rx="2" stroke="currentColor" stroke-width="1.4" />
    <circle cx="8.5" cy="9.5" r="1.5" stroke="currentColor" stroke-width="1.4" />
    <path d="M3 16L8 11L12 15L16 11L21 16" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
`;

function showMessage(text: string) {
  const message = document.createElement("p");
  message.className = "reviews-empty";
  message.textContent = text;
  gridEl.replaceChildren(message);
}

void fetchPortfolio().then((portfolio) => {
  if (!portfolio) {
    showMessage("Couldn't load the portfolio. Try refreshing the page.");
  } else {
    if (portfolio.projects.length === 0) showMessage("New work is on its way. Check back soon.");

    for (const project of portfolio.projects) {
      const card = document.createElement("a");
      card.className = "portfolio-card";
      card.href = `/project/${project.slug}`;

      const thumb = document.createElement("div");
      thumb.className = "portfolio-card__thumb";
      const cover = coverOf(project);
      if (cover) {
        const img = document.createElement("img");
        img.src = cover;
        img.alt = "";
        thumb.appendChild(img);
      } else {
        thumb.classList.add("portfolio-card__thumb--placeholder");
        thumb.innerHTML = placeholderThumbIcon;
      }

      const title = document.createElement("h2");
      title.className = "portfolio-card__title";
      title.textContent = project.title;

      const description = document.createElement("p");
      description.className = "portfolio-card__description";
      description.textContent = project.description;

      const body = document.createElement("div");
      body.className = "portfolio-card__body";
      body.append(title, description);

      card.append(thumb, body);
      gridEl.appendChild(card);
    }

    if (portfolio.commissions) {
      badgeEl.dataset.status = portfolio.commissions;
      badgeEl.lastElementChild!.textContent = `Commissions ${portfolio.commissions}`;
      badgeEl.hidden = false;
    }
    if (portfolio.commissions === "closed") {
      contactIntroEl.textContent = "I'm not taking commissions right now, but you can still send me a message.";
    }
  }

  // Links to /portfolio#contact land before the grid has loaded and pushed the
  // form down the page, so scroll to it again now.
  if (location.hash === "#contact") document.getElementById("contact")!.scrollIntoView();
});

// --- Contact ---

const discordLinkEl = document.getElementById("discord-link") as HTMLAnchorElement;
discordLinkEl.href = `https://discord.com/users/${config.discord.userId}`;

// The username comes from Lanyard so it stays right if it ever changes. If
// that fails, the plain "Message me on Discord" link still works.
void fetch(`https://api.lanyard.rest/v1/users/${config.discord.userId}`)
  .then((res) => res.json())
  .then((json) => {
    const username = json?.data?.discord_user?.username;
    if (typeof username === "string" && username) discordLinkEl.textContent = `@${username} on Discord`;
  })
  .catch(() => {});

const formEl = document.getElementById("contact-form") as HTMLFormElement;
const statusEl = document.getElementById("contact-status")!;
const submitEl = formEl.querySelector<HTMLButtonElement>("button[type=submit]")!;

function setStatus(text: string, tone?: "ok" | "error") {
  statusEl.textContent = text;
  statusEl.className = `review-form__status${tone ? ` review-form__status--${tone}` : ""}`;
}

formEl.addEventListener("submit", async (event) => {
  event.preventDefault();
  setStatus("Sending…");
  submitEl.disabled = true;
  try {
    const res = await fetch("/api/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(formEl))),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      formEl.reset();
      setStatus("Sent! I'll get back to you soon.", "ok");
    } else {
      setStatus(data.error ?? "Couldn't send that. Please try again.", "error");
    }
  } catch {
    setStatus("Couldn't reach the server. Check your connection and try again.", "error");
  } finally {
    submitEl.disabled = false;
  }
});
