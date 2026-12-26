import { itemThumb, parseYoutubeId, type PortfolioItem, type Project } from "../lib/portfolio";
import { MAX_MODEL_BYTES, uploadImage, uploadModel, uploadThumb } from "../lib/uploads";
import { api, authHeaders } from "./api";
import { pickPose } from "./pose-dialog";
import { byId, el, makeSortable, moved, plural, toast } from "./ui";

// Edits one group: its details, and the images, 3D models and videos inside it.

const KIND = { image: "Image", model: "3D model", youtube: "Video" };

const toSlug = (title: string) =>
  title
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "couldn't be uploaded");

export function createGroupEditor(events: { onSaved: (slug: string) => Promise<void>; onDeleted: () => Promise<void> }) {
  const view = byId("group-editor");
  const form = byId<HTMLFormElement>("group-form");
  const heading = byId("group-heading");
  const grid = byId("item-grid");
  const drop = byId("item-drop");
  const filesInput = byId<HTMLInputElement>("item-files");
  const youtubeInput = byId<HTMLInputElement>("item-youtube");
  const saveBtn = byId<HTMLButtonElement>("group-save");
  const statusEl = byId("group-status");
  const savedTools = byId("group-tools");
  const viewLink = byId<HTMLAnchorElement>("group-view");
  const reviewBtn = byId<HTMLButtonElement>("group-review-link");

  const field = <T extends HTMLElement = HTMLInputElement>(name: string) => form.elements.namedItem(name) as unknown as T;
  const fields = {
    title: field("title"),
    slug: field("slug"),
    description: field("description"),
    detail: field<HTMLTextAreaElement>("detail"),
    url: field("url"),
  };
  const visibility = () => form.elements.namedItem("visibility") as RadioNodeList;

  let slug: string | null = null; // null = a new group that hasn't been saved
  let items: PortfolioItem[] = [];
  let cover = ""; // "" = the first item
  let slugTouched = false;
  let busy = false;
  let savedState = "";

  function currentProject(): Project {
    const url = fields.url.value.trim().replace(/^http:\/\//i, "https://");
    return {
      slug: slug ?? fields.slug.value,
      title: fields.title.value,
      description: fields.description.value,
      detail: fields.detail.value,
      url: url && !/^https:\/\//i.test(url) ? `https://${url}` : url,
      image: cover,
      items,
      draft: visibility().value === "draft",
    };
  }
  const isDirty = () => !view.hidden && JSON.stringify(currentProject()) !== savedState;

  function setStatus(text: string, tone = "") {
    statusEl.textContent = text;
    statusEl.dataset.tone = tone;
  }
  function showDirty() {
    if (busy) return;
    if (isDirty()) setStatus("Unsaved changes", "warn");
    else setStatus(slug === null ? "" : "Everything's saved");
  }
  function setBusy(value: boolean) {
    busy = value;
    saveBtn.disabled = value;
  }

  // --- Items ---

  function setItems(next: PortfolioItem[]) {
    items = next;
    renderItems();
    showDirty();
  }

  function moveItem(from: number, to: number, focus?: string) {
    setItems(moved(items, from, to));
    if (focus) grid.children[to].querySelector<HTMLElement>(`[data-move="${focus}"]`)?.focus();
  }

  function renderItems() {
    grid.replaceChildren(...items.map(buildItem));
    byId("item-count").textContent = items.length > 0 ? plural(items.length, "item") : "";
  }

  function buildItem(item: PortfolioItem, index: number): HTMLElement {
    const name = `${KIND[item.type]} ${index + 1}`;
    const isCover = cover ? cover === itemThumb(item) : index === 0;

    const caption = el("input", {
      type: "text",
      maxlength: 200,
      value: item.caption,
      placeholder: "Caption or credit",
      "aria-label": `Caption for ${name}`,
    });
    caption.addEventListener("input", () => (item.caption = caption.value));
    caption.addEventListener("keydown", (event) => event.key === "Enter" && event.preventDefault());

    const move = (to: number, label: string, text: string) => {
      const button = el("button", { class: "icon-btn", "aria-label": `Move ${name} ${label}`, onclick: () => moveItem(index, to, label) }, text);
      button.disabled = to < 0 || to >= items.length;
      button.dataset.move = label;
      return button;
    };

    const coverBtn = el(
      "button",
      {
        class: "text-btn",
        "aria-pressed": String(isCover),
        onclick: () => {
          cover = itemThumb(item);
          renderItems();
          showDirty();
          grid.children[index].querySelector<HTMLElement>("[aria-pressed]")?.focus();
        },
      },
      isCover ? "Cover" : "Make cover",
    );

    const actions = el("div", { class: "item-card__actions" }, move(index - 1, "earlier", "←"), move(index + 1, "later", "→"), coverBtn);
    if (item.type === "model") actions.append(el("button", { class: "text-btn", "aria-label": `Change angle of ${name}`, onclick: () => void changeAngle(item) }, "Angle"));
    actions.append(
      el(
        "button",
        {
          class: "text-btn text-btn--danger",
          "aria-label": `Remove ${name}`,
          onclick: () => {
            if (cover === itemThumb(item)) cover = "";
            setItems(items.filter((i) => i !== item));
          },
        },
        "Remove",
      ),
    );

    return el(
      "li",
      { class: "item-card" },
      el(
        "div",
        { class: "thumb item-card__thumb", draggable: "true" },
        el("img", { src: itemThumb(item), alt: "", draggable: "false" }),
        ...(item.type === "image" ? [] : [el("span", { class: "item-card__kind" }, KIND[item.type])]),
      ),
      caption,
      actions,
    );
  }
  makeSortable(grid, ".item-card__thumb", (from, to) => moveItem(from, to));

  async function addModel(file: File, position: string) {
    if (file.size > MAX_MODEL_BYTES) throw new Error("is over 15 MB. Shrink its textures or lower the detail first");
    setStatus(`Opening ${position}…`);
    const pose = await pickPose(file, file.name);
    if (!pose) return;
    setStatus(`Uploading ${position}…`);
    const url = await uploadModel(file, authHeaders(), (percent) => setStatus(`Uploading ${position}… ${percent}%`));
    const thumb = await uploadThumb(pose.picture, authHeaders());
    setItems([...items, { type: "model", url, thumb, triangles: pose.triangles, view: pose.view, caption: "" }]);
  }

  async function changeAngle(item: Extract<PortfolioItem, { type: "model" }>) {
    if (busy) return;
    setBusy(true);
    setStatus("Opening the model…");
    try {
      const pose = await pickPose(item.url, item.caption || "Pick an angle", item.view);
      if (pose) {
        setStatus("Uploading the new thumbnail…");
        const thumb = await uploadThumb(pose.picture, authHeaders());
        if (cover === item.thumb) cover = thumb;
        setItems(items.map((i) => (i === item ? { ...item, thumb, view: pose.view } : i)));
      }
    } catch (error) {
      toast(`That model ${messageOf(error)}.`, "error");
    } finally {
      setBusy(false);
      showDirty();
    }
  }

  async function addFiles(files: File[]) {
    if (files.length === 0) return;
    if (busy) {
      toast("Wait for the current upload to finish first.", "error");
      return;
    }
    setBusy(true);
    const failed: string[] = [];
    for (const [i, file] of files.entries()) {
      const position = files.length === 1 ? file.name : `${i + 1} of ${files.length}`;
      try {
        if (/\.glb$/i.test(file.name)) await addModel(file, position);
        else if (/\.(gltf|fbx|obj|blend|stl|rbxm|rbxmx)$/i.test(file.name)) throw new Error("isn't a .glb. In Blender, use File > Export > glTF 2.0 and pick glTF Binary");
        else {
          setStatus(`Uploading ${position}…`);
          setItems([...items, { type: "image", ...(await uploadImage(file, authHeaders())), caption: "" }]);
        }
      } catch (error) {
        failed.push(`${file.name} ${messageOf(error)}.`);
      }
    }
    setBusy(false);
    showDirty();
    if (failed.length > 0) toast(failed.join(" "), "error");
  }

  filesInput.addEventListener("change", () => {
    const files = [...(filesInput.files ?? [])];
    filesInput.value = ""; // so picking the same file again still fires "change"
    void addFiles(files);
  });
  // Files can be dropped anywhere on the editor, so a near miss doesn't make
  // the browser open the file and leave the page.
  const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
  view.addEventListener("dragover", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    drop.classList.add("is-over");
  });
  view.addEventListener("dragleave", (event) => {
    if (!view.contains(event.relatedTarget as Node | null)) drop.classList.remove("is-over");
  });
  view.addEventListener("drop", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    drop.classList.remove("is-over");
    void addFiles([...(event.dataTransfer?.files ?? [])]);
  });

  function addYoutube() {
    const videoId = parseYoutubeId(youtubeInput.value);
    if (!videoId) {
      toast("That doesn't look like a YouTube video link.", "error");
      return;
    }
    youtubeInput.value = "";
    setItems([...items, { type: "youtube", videoId, caption: "" }]);
  }
  byId("item-youtube-add").addEventListener("click", addYoutube);
  youtubeInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    addYoutube();
  });

  // --- Details ---

  form.addEventListener("input", (event) => {
    if (event.target === fields.slug) slugTouched = fields.slug.value !== "";
    if (event.target === fields.title && slug === null && !slugTouched) fields.slug.value = toSlug(fields.title.value);
    showDirty();
  });

  function showSavedTools(project: Project | null) {
    fields.slug.disabled = project !== null;
    heading.textContent = project?.title || "New group";
    savedTools.hidden = project === null;
    const isPublic = project !== null && !project.draft;
    viewLink.hidden = reviewBtn.hidden = !isPublic;
    if (project) viewLink.href = `/project/${project.slug}`;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const project = structuredClone(currentProject());
    setBusy(true);
    setStatus("Saving…");
    const result = await api("/api/portfolio/admin", { action: "save", isNew: slug === null, project });
    setBusy(false);
    if (!result.ok) {
      setStatus("Not saved", "error");
      toast(result.error, "error");
      return;
    }
    slug = project.slug;
    savedState = JSON.stringify(project);
    showSavedTools(project);
    showDirty(); // still "unsaved" if something was typed while it was saving
    toast(project.draft ? "Saved as a draft. Visitors can't see it." : "Saved. It's live on your portfolio.");
    await events.onSaved(project.slug);
  });

  reviewBtn.addEventListener("click", async () => {
    const link = `${location.origin}/project/${slug}?review`;
    try {
      await navigator.clipboard.writeText(link);
      toast("Review link copied. Send it to your client.");
    } catch {
      window.prompt("Copy this review link:", link);
    }
  });

  byId("group-delete").addEventListener("click", async () => {
    if (busy || slug === null) return;
    if (!window.confirm(`Delete "${fields.title.value}" and everything uploaded to it? This can't be undone.`)) return;
    setBusy(true);
    const result = await api("/api/portfolio/admin", { action: "delete", slug });
    setBusy(false);
    if (!result.ok) {
      toast(result.error, "error");
      return;
    }
    savedState = JSON.stringify(currentProject()); // nothing left to lose, so don't ask about unsaved changes
    toast("Group deleted");
    await events.onDeleted();
  });

  window.addEventListener("beforeunload", (event) => {
    if (busy || isDirty()) event.preventDefault();
  });

  return {
    open(project: Project | null) {
      form.reset();
      slug = project?.slug ?? null;
      slugTouched = false;
      fields.title.value = project?.title ?? "";
      fields.slug.value = project?.slug ?? "";
      fields.description.value = project?.description ?? "";
      fields.detail.value = project?.detail ?? "";
      fields.url.value = project?.url ?? "";
      visibility().value = project?.draft ? "draft" : "live";
      cover = project?.image.startsWith("https://") ? project.image : ""; // older projects could hold any text here
      items = structuredClone(project?.items ?? []);
      view.hidden = false;
      renderItems();
      showSavedTools(project);
      savedState = JSON.stringify(currentProject());
      showDirty();
      if (!project) fields.title.focus();
    },
    close() {
      view.hidden = true;
    },
    mayLeave(): boolean {
      if (busy) {
        toast("Wait for the upload or save to finish first.", "error");
        return false;
      }
      return !isDirty() || window.confirm("Leave without saving your changes to this group?");
    },
  };
}
