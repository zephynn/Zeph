// Small building blocks shared by every tab of /admin.

type Attrs = Record<string, string | number | boolean | ((event: MouseEvent) => void)>;

/** el("button", { class: "btn", onclick: save }, "Save"). Text is never parsed as HTML. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Array<Node | string>): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (tag === "button") node.setAttribute("type", "button");
  for (const [name, value] of Object.entries(attrs)) {
    if (typeof value === "function") node.addEventListener("click", value as EventListener);
    else if (typeof value === "boolean") node.toggleAttribute(name, value);
    else node.setAttribute(name, String(value));
  }
  node.append(...children);
  return node;
}

export const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export const plural = (count: number, word: string) => `${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`;

export function moved<T>(list: T[], from: number, to: number): T[] {
  const copy = [...list];
  copy.splice(to, 0, ...copy.splice(from, 1));
  return copy;
}

let toastTimer = 0;

/** A short message at the bottom of the screen. A popover, so it also shows above open dialogs. */
export function toast(message: string, tone: "ok" | "error" = "ok") {
  const box = byId("toast");
  box.textContent = message;
  box.dataset.tone = tone;
  if (box.matches(":popover-open")) box.hidePopover();
  box.showPopover();
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => box.hidePopover(), tone === "error" ? 8000 : 3500);
}

/**
 * Mouse drag-and-drop reordering for a grid. Touch screens don't fire these
 * events, so every card also has arrow buttons. `handle` picks the part of a
 * card you can grab, which leaves text fields inside it selectable.
 */
export function makeSortable(grid: HTMLElement, handle: string, onMove: (from: number, to: number) => void) {
  let from = -1;
  const cardAt = (event: Event) => [...grid.children].findIndex((card) => card.contains(event.target as Node));
  const mark = (index: number) => [...grid.children].forEach((card, i) => card.classList.toggle("is-drop-target", i === index));

  grid.addEventListener("dragstart", (event) => {
    if (!(event.target as HTMLElement).closest(handle)) return;
    from = cardAt(event);
    grid.children[from]?.classList.add("is-dragging");
    event.dataTransfer!.effectAllowed = "move";
    event.dataTransfer!.setData("text/plain", ""); // Firefox won't start a drag without data
  });
  grid.addEventListener("dragover", (event) => {
    if (from < 0) return;
    event.preventDefault();
    const over = cardAt(event);
    mark(over === from ? -1 : over);
  });
  grid.addEventListener("drop", (event) => {
    if (from < 0) return;
    event.preventDefault();
    const to = cardAt(event);
    if (to >= 0 && to !== from) onMove(from, to);
  });
  grid.addEventListener("dragend", () => {
    grid.children[from]?.classList.remove("is-dragging");
    mark(-1);
    from = -1;
  });
}
