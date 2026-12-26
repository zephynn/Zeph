import { uploadImage } from "./image-upload";
import { coverOf, fetchPortfolio, itemThumb, parseYoutubeId, type PortfolioItem, type Project } from "./portfolio";

// The Portfolio section of /admin: the list of groups, and the form that edits
// one group and the images and videos inside it.

type Tone = "ok" | "error";

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function setStatus(el: HTMLElement, text: string, tone?: Tone) {
  el.textContent = text;
  el.className = `review-form__status${tone ? ` review-form__status--${tone}` : ""}`;
}

function button(label: string, className: string, onClick: () => void, ariaLabel?: string): HTMLButtonElement {
  const el = document.createElement("button");
  el.type = "button";
  el.className = className;
  el.textContent = label;
  if (ariaLabel) el.setAttribute("aria-label", ariaLabel);
  el.addEventListener("click", onClick);
  return el;
}

function moved<T>(list: T[], from: number, to: number): T[] {
  const copy = [...list];
  copy.splice(to, 0, ...copy.splice(from, 1));
  return copy;
}

const toSlug = (title: string) =>
  title
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export function initPortfolioAdmin(authHeaders: (extra?: Record<string, string>) => Record<string, string>) {
  const listEl = byId("portfolio-admin-list");
  const listStatus = byId("portfolio-list-status");
  const commissionsEl = byId<HTMLSelectElement>("commissions-select");
  const form = byId<HTMLFormElement>("portfolio-form");
  const formMode = byId("portfolio-form-mode");
  const formStatus = byId("portfolio-form-status");
  const saveBtn = byId<HTMLButtonElement>("portfolio-form-submit");
  const cancelBtn = byId<HTMLButtonElement>("portfolio-form-cancel");
  const itemListEl = byId("item-list");
  const dropEl = byId("item-drop");
  const filesEl = byId<HTMLInputElement>("item-files");
  const youtubeEl = byId<HTMLInputElement>("item-youtube");

  const field = <T extends HTMLElement = HTMLInputElement>(name: string) => form.elements.namedItem(name) as unknown as T;
  const fields = {
    slug: field("slug"),
    title: field("title"),
    description: field("description"),
    detail: field<HTMLTextAreaElement>("detail"),
    url: field("url"),
    draft: field("draft"),
  };

  let projects: Project[] = [];
  let editingSlug: string | null = null;
  let items: PortfolioItem[] = [];
  let cover = ""; // "" = the first item
  let slugTouched = false;
  let dirty = false;
  let busy = false; // uploading or saving: switching group now would mix two groups up

  async function post(body: Record<string, unknown>): Promise<{ ok: boolean; error: string }> {
    try {
      const res = await fetch("/api/portfolio/admin", {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, error: data.error ?? "Something went wrong." };
    } catch {
      return { ok: false, error: "Could not reach the server." };
    }
  }

  async function refresh() {
    const portfolio = await fetchPortfolio(authHeaders());
    if (!portfolio) {
      setStatus(listStatus, "Could not load the portfolio.", "error");
      return;
    }
    projects = portfolio.projects;
    commissionsEl.value = portfolio.commissions ?? "";
    renderList();
  }

  // --- Groups ---

  function renderList() {
    if (projects.length === 0) {
      const empty = document.createElement("p");
      empty.className = "reviews-empty";
      empty.textContent = "No groups yet. Add your first one below.";
      listEl.replaceChildren(empty);
      return;
    }
    listEl.replaceChildren(...projects.map(buildGroupRow));
  }

  function buildGroupRow(project: Project, index: number): HTMLElement {
    const row = document.createElement("div");
    row.className = "admin-review group-admin-row";

    const thumb = document.createElement("div");
    thumb.className = "group-admin-row__thumb";
    const src = coverOf(project);
    if (src) {
      const img = document.createElement("img");
      img.src = src;
      img.alt = "";
      thumb.appendChild(img);
    }

    const text = document.createElement("div");
    text.className = "media-admin-row__text";
    const title = document.createElement("span");
    title.className = "review-card__name";
    title.textContent = project.title;
    const meta = document.createElement("span");
    meta.className = "admin-review__project";
    const count = `${project.items.length} item${project.items.length === 1 ? "" : "s"}`;
    meta.textContent = project.draft ? `Draft · ${count}` : count;
    text.append(title, meta);

    const actions = document.createElement("div");
    actions.className = "admin-review__actions";
    const up = button("↑", "item-button", () => void moveGroup(index, index - 1), `Move ${project.title} up`);
    const down = button("↓", "item-button", () => void moveGroup(index, index + 1), `Move ${project.title} down`);
    up.disabled = index === 0;
    down.disabled = index === projects.length - 1;
    actions.append(up, down, button("Edit", "admin-review__approve", () => startEditing(project)));
    if (!project.draft) actions.append(button("Copy review link", "item-button", () => void copyReviewLink(project)));
    actions.append(button("Delete", "admin-review__reject", () => void deleteGroup(project)));

    row.append(thumb, text, actions);
    return row;
  }

  async function moveGroup(from: number, to: number) {
    projects = moved(projects, from, to);
    renderList();
    const result = await post({ action: "order", order: projects.map((p) => p.slug) });
    if (result.ok) setStatus(listStatus, "Order saved.", "ok");
    else {
      await refresh();
      setStatus(listStatus, result.error, "error");
    }
  }

  async function copyReviewLink(project: Project) {
    const link = `${location.origin}/project/${project.slug}?review`;
    try {
      await navigator.clipboard.writeText(link);
      setStatus(listStatus, "Review link copied. Send it to your client.", "ok");
    } catch {
      setStatus(listStatus, link);
    }
  }

  async function deleteGroup(project: Project) {
    if (busy) return;
    if (!window.confirm(`Delete "${project.title}" and its uploaded images? This can't be undone.`)) return;
    const result = await post({ action: "delete", slug: project.slug });
    if (!result.ok) {
      setStatus(listStatus, result.error, "error");
      return;
    }
    if (editingSlug === project.slug) resetForm();
    setStatus(listStatus, `Deleted "${project.title}".`, "ok");
    await refresh();
  }

  commissionsEl.addEventListener("change", async () => {
    const result = await post({ action: "commissions", value: commissionsEl.value });
    setStatus(listStatus, result.ok ? `Commissions are now ${commissionsEl.value}.` : result.error, result.ok ? "ok" : "error");
    if (!result.ok) await refresh();
  });

  // --- Items inside the group being edited ---

  function setItems(next: PortfolioItem[]) {
    items = next;
    dirty = true;
    renderItems();
  }

  function renderItems() {
    itemListEl.replaceChildren(...items.map(buildItemRow));
  }

  function buildItemRow(item: PortfolioItem, index: number): HTMLElement {
    const row = document.createElement("li");
    row.className = "item-row";
    const name = `item ${index + 1}`;

    const img = document.createElement("img");
    img.src = itemThumb(item);
    img.alt = "";

    const caption = document.createElement("input");
    caption.type = "text";
    caption.maxLength = 200;
    caption.value = item.caption;
    caption.placeholder = item.type === "youtube" ? "Video caption or credit" : "Caption or credit";
    caption.setAttribute("aria-label", `Caption for ${name}`);
    caption.addEventListener("input", () => {
      item.caption = caption.value;
      dirty = true;
    });
    // Enter in a caption shouldn't submit the whole form.
    caption.addEventListener("keydown", (event) => event.key === "Enter" && event.preventDefault());

    const isCover = cover ? cover === itemThumb(item) : index === 0;
    const coverBtn = button(isCover ? "Cover" : "Make cover", "item-button", () => {
      cover = itemThumb(item);
      dirty = true;
      renderItems();
    });
    coverBtn.setAttribute("aria-pressed", String(isCover));

    const up = button("↑", "item-button", () => setItems(moved(items, index, index - 1)), `Move ${name} up`);
    const down = button("↓", "item-button", () => setItems(moved(items, index, index + 1)), `Move ${name} down`);
    up.disabled = index === 0;
    down.disabled = index === items.length - 1;
    const remove = button(
      "Remove",
      "item-button",
      () => {
        if (cover === itemThumb(item)) cover = "";
        setItems(items.filter((i) => i !== item));
      },
      `Remove ${name}`,
    );

    const actions = document.createElement("div");
    actions.className = "item-row__actions";
    actions.append(up, down, coverBtn, remove);
    row.append(img, caption, actions);
    return row;
  }

  function setBusy(value: boolean) {
    busy = value;
    saveBtn.disabled = value;
    cancelBtn.disabled = value;
  }

  async function addFiles(files: File[]) {
    if (busy || files.length === 0) return;
    setBusy(true);
    const failed: string[] = [];
    for (const [i, file] of files.entries()) {
      setStatus(formStatus, `Uploading ${i + 1} of ${files.length}…`);
      try {
        setItems([...items, { type: "image", ...(await uploadImage(file, authHeaders())), caption: "" }]);
      } catch (error) {
        failed.push(`${file.name}: ${error instanceof Error ? error.message : "couldn't be uploaded"}`);
      }
    }
    setBusy(false);
    if (failed.length > 0) setStatus(formStatus, `Not uploaded. ${failed.join(". ")}`, "error");
    else setStatus(formStatus, "Uploaded. Press Save group to publish the change.", "ok");
  }

  filesEl.addEventListener("change", () => {
    const files = [...(filesEl.files ?? [])];
    filesEl.value = ""; // so picking the same file again still fires "change"
    void addFiles(files);
  });
  dropEl.addEventListener("dragover", (event) => {
    event.preventDefault();
    dropEl.classList.add("is-over");
  });
  dropEl.addEventListener("dragleave", () => dropEl.classList.remove("is-over"));
  dropEl.addEventListener("drop", (event) => {
    event.preventDefault();
    dropEl.classList.remove("is-over");
    void addFiles([...(event.dataTransfer?.files ?? [])]);
  });

  function addYoutube() {
    const videoId = parseYoutubeId(youtubeEl.value);
    if (!videoId) {
      setStatus(formStatus, "That doesn't look like a YouTube video link.", "error");
      return;
    }
    youtubeEl.value = "";
    setItems([...items, { type: "youtube", videoId, caption: "" }]);
    setStatus(formStatus, "Video added. Press Save group to publish the change.", "ok");
  }
  byId("item-youtube-add").addEventListener("click", addYoutube);
  youtubeEl.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      addYoutube();
    }
  });

  // --- Group form ---

  const mayDiscard = () => !dirty || window.confirm("Discard your unsaved changes to this group?");

  function startEditing(project: Project) {
    if (busy || !mayDiscard()) return;
    editingSlug = project.slug;
    formMode.textContent = `Editing "${project.title}"`;
    fields.slug.value = project.slug;
    fields.slug.disabled = true;
    fields.title.value = project.title;
    fields.description.value = project.description;
    fields.detail.value = project.detail;
    fields.url.value = project.url;
    fields.draft.checked = project.draft;
    cover = project.image.startsWith("https://") ? project.image : ""; // older projects could hold any text here
    items = project.items.map((item) => ({ ...item }));
    renderItems();
    dirty = false;
    cancelBtn.hidden = false;
    setStatus(formStatus, "");
    form.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function resetForm() {
    editingSlug = null;
    form.reset();
    fields.slug.disabled = false;
    slugTouched = false;
    cover = "";
    items = [];
    renderItems();
    dirty = false;
    formMode.textContent = "Add a new group";
    cancelBtn.hidden = true;
  }

  form.addEventListener("input", () => (dirty = true));
  fields.slug.addEventListener("input", () => (slugTouched = fields.slug.value !== ""));
  fields.title.addEventListener("input", () => {
    if (editingSlug === null && !slugTouched) fields.slug.value = toSlug(fields.title.value);
  });

  cancelBtn.addEventListener("click", () => {
    if (!mayDiscard()) return;
    resetForm();
    setStatus(formStatus, "");
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const url = fields.url.value.trim().replace(/^http:\/\//i, "https://");

    setBusy(true);
    setStatus(formStatus, "Saving…");
    const result = await post({
      action: "save",
      isNew: editingSlug === null,
      project: {
        slug: editingSlug ?? fields.slug.value,
        title: fields.title.value,
        description: fields.description.value,
        detail: fields.detail.value,
        url: url && !/^https:\/\//i.test(url) ? `https://${url}` : url,
        image: cover,
        items,
        draft: fields.draft.checked,
      },
    });
    setBusy(false);

    if (!result.ok) {
      setStatus(formStatus, result.error, "error");
      return;
    }
    const message = fields.draft.checked ? "Saved as a draft." : "Saved! It's live on your portfolio.";
    resetForm();
    setStatus(formStatus, message, "ok");
    await refresh();
  });

  window.addEventListener("beforeunload", (event) => {
    if (dirty || busy) event.preventDefault();
  });

  return { projects: () => projects, refresh };
}
