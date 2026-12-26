import { coverOf, fetchPortfolio, type Project } from "../lib/portfolio";
import { api, authHeaders } from "./api";
import { createGroupEditor } from "./group-editor";
import { byId, el, makeSortable, moved, plural, toast } from "./ui";

// The Portfolio tab: a grid of groups, or the editor for one of them.
// #portfolio = the grid, #portfolio/<slug> = edit, #portfolio/+ = new group.

export const NEW_GROUP = "+"; // can't clash with a real slug

export function initPortfolio() {
  const gridView = byId("portfolio-grid-view");
  const gridEl = byId("group-grid");
  const commissionInputs = [...document.querySelectorAll<HTMLInputElement>('input[name="commissions"]')];

  let projects: Project[] = [];
  let current: string | null = null;

  const editor = createGroupEditor({
    onSaved: async (slug) => {
      if (current === NEW_GROUP) {
        current = slug;
        history.replaceState(null, "", `#portfolio/${slug}`);
      }
      await refresh();
    },
    onDeleted: async () => {
      await refresh();
      location.hash = "#portfolio";
    },
  });

  async function refresh(): Promise<boolean> {
    const portfolio = await fetchPortfolio(authHeaders());
    if (!portfolio) {
      toast("Couldn't load the portfolio. Refresh to try again.", "error");
      return false;
    }
    projects = portfolio.projects;
    for (const input of commissionInputs) input.checked = input.value === portfolio.commissions;
    renderGrid();
    return true;
  }

  function buildCard(project: Project, index: number): HTMLElement {
    const src = coverOf(project);
    const card = el(
      "article",
      { class: "group-card" },
      el(
        "a",
        { class: "group-card__link", href: `#portfolio/${project.slug}`, draggable: "true" },
        el("span", { class: "thumb" }, ...(src ? [el("img", { src, alt: "", draggable: "false" })] : [])),
        el("span", { class: "group-card__title" }, project.title),
      ),
    );

    const move = (to: number, label: string, text: string) => {
      const button = el("button", { class: "icon-btn", "aria-label": `Move ${project.title} ${label}`, onclick: () => void reorder(index, to, label) }, text);
      button.disabled = to < 0 || to >= projects.length;
      button.dataset.move = label;
      return button;
    };
    card.append(
      el(
        "div",
        { class: "group-card__foot" },
        el("span", { class: project.draft ? "state state--draft" : "state" }, project.draft ? "Draft" : "Live"),
        el("span", { class: "muted" }, plural(project.items.length, "item")),
        el("span", { class: "group-card__move" }, move(index - 1, "earlier", "←"), move(index + 1, "later", "→")),
      ),
    );
    return card;
  }

  function renderGrid() {
    if (projects.length > 0) {
      gridEl.replaceChildren(...projects.map(buildCard));
      return;
    }
    gridEl.replaceChildren(
      el(
        "a",
        { class: "empty-card", href: `#portfolio/${NEW_GROUP}` },
        el("strong", {}, "Make your first group"),
        el("span", {}, "A group is a set of work, like “Weapon Models”. It can hold images, 3D models and YouTube videos."),
      ),
    );
  }

  async function reorder(from: number, to: number, focus?: string) {
    projects = moved(projects, from, to);
    renderGrid();
    if (focus) gridEl.children[to].querySelector<HTMLElement>(`[data-move="${focus}"]`)?.focus();
    const result = await api("/api/portfolio/admin", { action: "order", order: projects.map((p) => p.slug) });
    if (result.ok) toast("Order saved");
    else {
      await refresh();
      toast(result.error, "error");
    }
  }
  makeSortable(gridEl, ".group-card__link", (from, to) => void reorder(from, to));

  for (const input of commissionInputs) {
    input.addEventListener("change", async () => {
      const result = await api("/api/portfolio/admin", { action: "commissions", value: input.value });
      if (result.ok) toast(`Commissions are now ${input.value}`);
      else {
        await refresh();
        toast(result.error, "error");
      }
    });
  }

  /** Shows the grid (null) or one group. False when the open group has to stay, e.g. unsaved changes. */
  function show(target: string | null): boolean {
    if (target === current) return true;
    if (current !== null && !editor.mayLeave()) return false;
    const project = projects.find((p) => p.slug === target);
    current = target === NEW_GROUP || project ? target : null;
    if (current === null) {
      if (target !== null) history.replaceState(null, "", "#portfolio"); // that group no longer exists
      editor.close();
    } else {
      editor.open(project ?? null);
    }
    gridView.hidden = current !== null;
    window.scrollTo(0, 0);
    return true;
  }

  return { refresh, show, projects: () => projects, current: () => current };
}
