import type { ModelViewer } from "./model-viewer";
import type { PortfolioItem } from "./portfolio";

// Full-screen viewer for a group's images, videos and 3D models. A native <dialog>, so
// Escape, focus trapping and returning focus come from the browser.

const SWIPE_PX = 50;

const ICONS = {
  close: "M6 6L18 18M18 6L6 18",
  prev: "M15 6L9 12L15 18",
  next: "M9 6L15 12L9 18",
};

function iconButton(kind: keyof typeof ICONS, label: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `lightbox__button lightbox__button--${kind}`;
  button.setAttribute("aria-label", label);
  button.innerHTML = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="${ICONS[kind]}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>`;
  button.addEventListener("click", onClick);
  return button;
}

export function openLightbox(items: PortfolioItem[], startIndex: number, groupTitle: string) {
  let index = startIndex;

  const dialog = document.createElement("dialog");
  dialog.className = "lightbox";
  dialog.setAttribute("aria-label", groupTitle);

  const stage = document.createElement("div");
  stage.className = "lightbox__stage";
  const caption = document.createElement("p");
  caption.className = "lightbox__caption";
  const counter = document.createElement("p");
  counter.className = "lightbox__counter";
  counter.setAttribute("aria-live", "polite");

  let viewer: ModelViewer | null = null;
  let shown = 0; // goes up with every item, so a model that finishes loading late can tell it's been left

  function leave() {
    shown++;
    viewer?.dispose();
    viewer = null;
  }

  async function showModel(item: Extract<PortfolioItem, { type: "model" }>) {
    const turn = shown;
    const preview = document.createElement("img");
    preview.src = item.thumb;
    preview.alt = "";
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.textContent = "Loading 3D model…";
    const loading = document.createElement("div");
    loading.className = "lightbox__loading";
    loading.append(preview, status);
    stage.replaceChildren(loading);
    try {
      const { createModelViewer } = await import("./model-viewer");
      if (turn !== shown) return;
      const loaded = await createModelViewer(item.url, {
        label: item.caption || groupTitle,
        view: item.view,
        onProgress: (percent) => (status.textContent = `Loading 3D model… ${percent}%`),
      });
      if (turn !== shown) {
        loaded.dispose();
        return;
      }
      viewer = loaded;
      stage.replaceChildren(loaded.element);
    } catch (error) {
      console.error("Could not show the 3D model", error);
      status.textContent = "This 3D model couldn't be loaded on your device, so here's a picture of it.";
    }
  }

  function show() {
    leave();
    const item = items[index];
    if (item.type === "image") {
      const img = document.createElement("img");
      img.width = item.width;
      img.height = item.height;
      img.alt = item.caption || `${groupTitle}, image ${index + 1}`;
      img.draggable = false;
      // The grid's small version shows instantly while the full one loads.
      img.style.backgroundImage = `url("${item.thumb}")`;
      img.addEventListener("load", () => (img.style.backgroundImage = ""));
      img.src = item.url;
      stage.replaceChildren(img);
    } else if (item.type === "model") {
      void showModel(item);
    } else {
      const frame = document.createElement("iframe");
      frame.title = item.caption || `${groupTitle}, video ${index + 1}`;
      frame.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
      frame.allowFullscreen = true;
      frame.referrerPolicy = "strict-origin-when-cross-origin"; // YouTube refuses to play without a referrer
      frame.src = `https://www.youtube-nocookie.com/embed/${item.videoId}?autoplay=1&rel=0`;
      stage.replaceChildren(frame);
    }
    caption.textContent = item.caption;
    counter.textContent = items.length > 1 ? `${index + 1} / ${items.length}` : "";
  }

  function step(by: number) {
    if (items.length < 2) return;
    index = (index + by + items.length) % items.length;
    show();
  }

  const footer = document.createElement("div");
  footer.className = "lightbox__footer";
  footer.append(caption, counter);
  dialog.append(stage, footer, iconButton("close", "Close", () => dialog.close()));
  if (items.length > 1) {
    dialog.append(iconButton("prev", "Previous", () => step(-1)), iconButton("next", "Next", () => step(1)));
  }

  dialog.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") step(-1);
    if (event.key === "ArrowRight") step(1);
  });
  // Clicking the empty space around the image closes; the image itself doesn't.
  stage.addEventListener("click", (event) => {
    if (event.target === stage) dialog.close();
  });

  let touchStart: { x: number; y: number } | null = null;
  stage.addEventListener(
    "touchstart",
    (event) => {
      if (viewer) return; // dragging turns the model
      const touch = event.touches[0];
      touchStart = event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null; // two fingers = pinch zoom
    },
    { passive: true },
  );
  stage.addEventListener("touchend", (event) => {
    if (!touchStart) return;
    const dx = event.changedTouches[0].clientX - touchStart.x;
    const dy = event.changedTouches[0].clientY - touchStart.y;
    touchStart = null;
    if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
  });

  dialog.addEventListener("close", () => {
    leave();
    document.documentElement.classList.remove("has-lightbox");
    dialog.remove(); // also stops any playing video
  });

  show();
  document.body.appendChild(dialog);
  document.documentElement.classList.add("has-lightbox");
  dialog.showModal();
}
