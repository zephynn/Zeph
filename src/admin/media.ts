import { buildCover, fetchMedia, mediaId, TYPE_LABEL, type MediaItem, type MediaSearchResult, type MediaType } from "../lib/media";
import { api } from "./api";
import { byId, el, plural, toast } from "./ui";

// The Media tab: search for something to add, or click a cover on the shelf to
// edit it. Both open the same dialog.

type Details = Omit<MediaItem, "id" | "note" | "rating" | "favourite" | "addedAt">;

export function initMedia() {
  const searchForm = byId<HTMLFormElement>("media-search");
  const searchBtn = searchForm.querySelector<HTMLButtonElement>("button")!;
  const resultsBox = byId("media-results-box");
  const resultsEl = byId("media-results");
  const shelfEl = byId("media-shelf");
  const filterEl = byId<HTMLSelectElement>("media-filter");
  const dialog = byId<HTMLDialogElement>("media-dialog");
  const form = byId<HTMLFormElement>("media-form");
  const deleteBtn = byId<HTMLButtonElement>("media-delete");
  const saveBtn = byId<HTMLButtonElement>("media-save");

  const field = <T extends HTMLElement = HTMLInputElement>(from: HTMLFormElement, name: string) => from.elements.namedItem(name) as unknown as T;
  const typeField = field<HTMLSelectElement>(searchForm, "type");
  const queryField = field(searchForm, "query");
  const rating = field<HTMLSelectElement>(form, "rating");
  const favourite = field(form, "favourite");
  const note = field<HTMLTextAreaElement>(form, "note");

  let shelf: MediaItem[] = [];
  let open: { id: string; details: Details } | null = null;

  async function refresh() {
    shelf = await fetchMedia();
    renderShelf();
  }

  function tile(item: Pick<MediaItem, "type" | "title" | "cover">, sub: string, onclick: () => void, starred = false): HTMLElement {
    return el(
      "button",
      { class: "media-tile", onclick },
      buildCover(item, { favourite: starred }),
      el("span", { class: "media-tile__title" }, item.title),
      el("span", { class: "muted" }, sub),
    );
  }

  function renderShelf() {
    const items = shelf.filter((item) => !filterEl.value || item.type === filterEl.value);
    byId("media-count").textContent = plural(items.length, "item");
    shelfEl.replaceChildren(
      ...(items.length > 0
        ? items.map((item) => {
            const facts = [item.rating ? "★".repeat(item.rating) : "Not rated", item.type === "song" && !item.preview ? "no preview" : ""];
            return tile(item, facts.filter(Boolean).join(", "), () => edit(item), item.favourite);
          })
        : [el("p", { class: "muted" }, "Nothing here yet. Search above to add something.")]),
    );
  }
  filterEl.addEventListener("change", renderShelf);

  // --- Search ---

  searchForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const query = queryField.value.trim();
    if (!query) return;
    searchBtn.disabled = true;
    searchBtn.textContent = "Searching…";
    const result = await api(`/api/media/search?${new URLSearchParams({ type: typeField.value as MediaType, q: query })}`);
    searchBtn.disabled = false;
    searchBtn.textContent = "Search";
    if (!result.ok) {
      toast(result.error, "error");
      return;
    }
    const results: MediaSearchResult[] = Array.isArray(result.data.results) ? result.data.results : [];
    resultsBox.hidden = false;
    resultsEl.replaceChildren(
      ...(results.length > 0
        ? results.map((r) => tile(r, [r.by, r.year].filter(Boolean).join(", "), () => void pick(r)))
        : [el("p", { class: "muted" }, "No matches. Try a different spelling or type.")]),
    );
  });

  function clearSearch() {
    resultsBox.hidden = true;
    resultsEl.replaceChildren();
    queryField.value = "";
  }
  byId("media-results-close").addEventListener("click", clearSearch);

  async function pick(result: MediaSearchResult) {
    const existing = shelf.find((item) => item.id === mediaId(result));
    if (existing) {
      edit(existing);
      toast("Already on your shelf, so you're editing it.");
      return;
    }
    const found = await api(`/api/media/search?${new URLSearchParams({ type: result.type, id: result.externalId })}`);
    if (!found.ok || !found.data.item) {
      toast(found.ok ? "Couldn't load the details for that one." : found.error, "error");
      return;
    }
    show(mediaId(result), found.data.item, null);
  }

  // --- Dialog ---

  const edit = (item: MediaItem) => show(item.id, item, item);

  function show(id: string, details: Details, saved: MediaItem | null) {
    open = { id, details };
    byId("media-dialog-cover").replaceChildren(buildCover(details, { eager: true }));
    byId("media-dialog-title").textContent = details.title;
    byId("media-dialog-sub").textContent = [TYPE_LABEL[details.type], details.by, details.year].filter(Boolean).join(", ");
    rating.value = String(saved?.rating ?? 0);
    favourite.checked = saved?.favourite ?? false;
    note.value = saved?.note ?? "";
    deleteBtn.hidden = saved === null;
    saveBtn.textContent = saved ? "Save" : "Add to shelf";
    dialog.showModal();
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!open) return;
    const { id, details } = open;
    const item = {
      id,
      type: details.type,
      title: details.title,
      by: details.by,
      year: details.year,
      cover: details.cover,
      url: details.url,
      overview: details.overview,
      facts: details.facts,
      preview: details.preview ?? "",
      note: note.value,
      rating: Number(rating.value) || 0,
      favourite: favourite.checked,
    };
    saveBtn.disabled = true;
    const result = await api("/api/media/items", { action: "save", item });
    saveBtn.disabled = false;
    if (!result.ok) {
      toast(result.error, "error");
      return;
    }
    dialog.close();
    clearSearch();
    toast(`Saved "${details.title}"`);
    await refresh();
  });

  deleteBtn.addEventListener("click", async () => {
    if (!open || !window.confirm(`Remove "${open.details.title}" from your shelf?`)) return;
    const { id, details } = open;
    const result = await api("/api/media/items", { action: "delete", id });
    if (!result.ok) {
      toast(result.error, "error");
      return;
    }
    dialog.close();
    toast(`Removed "${details.title}"`);
    await refresh();
  });

  return { refresh };
}
