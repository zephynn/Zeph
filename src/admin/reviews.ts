import { api } from "./api";
import { byId, el, plural, toast } from "./ui";

// The Reviews tab: approve or reject what clients send in.

interface Review {
  id: string;
  projectId: string;
  name: string;
  rating: number;
  comment: string;
  status: "pending" | "approved";
  createdAt: number;
}

const stars = (rating: number) => "★".repeat(rating) + "☆".repeat(5 - rating);

function burstConfetti(x: number, y: number) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const colors = ["#23a55a", "#60a5fa", "#f0b132", "#f9a8d4", "#a78bfa"];
  for (let i = 0; i < 24; i++) {
    const piece = el("div", { class: "confetti-piece" });
    piece.style.left = `${x}px`;
    piece.style.top = `${y}px`;
    piece.style.background = colors[i % colors.length];
    const angle = Math.random() * Math.PI * 2;
    const distance = 60 + Math.random() * 100;
    piece.style.setProperty("--dx", `${Math.cos(angle) * distance}px`);
    piece.style.setProperty("--dy", `${Math.sin(angle) * distance - 40}px`);
    piece.style.setProperty("--rot", `${Math.random() * 720 - 360}deg`);
    document.body.appendChild(piece);
    piece.addEventListener("animationend", () => piece.remove());
  }
}

function toCsvField(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function initReviews(projectTitle: (slug: string) => string) {
  let reviews: Review[] = [];
  let totalViews = 0;
  const exportBtn = byId<HTMLButtonElement>("export-csv");

  /** Returns what went wrong, or null when it loaded. */
  async function refresh() {
    const result = await api("/api/reviews/admin-data");
    if (!result.ok) return result;
    reviews = Array.isArray(result.data.reviews) ? result.data.reviews : [];
    totalViews = Number(result.data.totalViews) || 0;
    render();
    return null;
  }

  function buildReview(review: Review): HTMLElement {
    const act = async (action: "approve" | "reject", event: MouseEvent) => {
      if (action === "reject" && !window.confirm(`Delete ${review.name}'s review? This can't be undone.`)) return;
      const { clientX, clientY } = event;
      const result = await api("/api/reviews/moderate", { id: review.id, action });
      if (!result.ok) {
        toast(result.error, "error");
        return;
      }
      if (action === "approve") burstConfetti(clientX, clientY);
      toast(action === "approve" ? "Approved. It's on your site." : "Review deleted");
      await refresh();
    };

    const actions = el("div", { class: "review__actions" });
    if (review.status === "pending") {
      actions.append(el("button", { class: "btn", onclick: (event) => void act("approve", event) }, "Approve"));
    }
    actions.append(
      el("button", { class: "btn btn--danger", onclick: (event) => void act("reject", event) }, review.status === "pending" ? "Reject" : "Delete"),
    );

    return el(
      "article",
      { class: "review" },
      el(
        "div",
        { class: "review__head" },
        el("strong", {}, review.name),
        el("span", { class: "review__stars", role: "img", "aria-label": `${review.rating} out of 5 stars` }, stars(review.rating)),
        el("span", { class: "muted" }, `${projectTitle(review.projectId)}, ${new Date(review.createdAt).toLocaleDateString()}`),
      ),
      el("p", {}, review.comment),
      actions,
    );
  }

  function render() {
    const pending = reviews.filter((r) => r.status === "pending");
    const approved = reviews.filter((r) => r.status === "approved");

    const badge = byId("reviews-badge");
    badge.hidden = pending.length === 0;
    badge.textContent = String(pending.length);

    const views = plural(totalViews, "site view");
    if (approved.length === 0) {
      byId("reviews-summary").textContent = `${views}. No approved reviews yet, plant the first one 🌱`;
    } else {
      const average = approved.reduce((sum, r) => sum + r.rating, 0) / approved.length;
      const vibe =
        average >= 4.5 ? "🔥 Certified banger reputation" : average >= 3.5 ? "😌 Solid, no notes" : average >= 2.5 ? "😬 Mixed bag energy" : "💀 Rough crowd out there";
      byId("reviews-summary").textContent = `${average.toFixed(1)} average from ${plural(approved.length, "review")}, ${views}. ${vibe}`;
    }

    const fill = (id: string, list: Review[], empty: string) =>
      byId(id).replaceChildren(...(list.length > 0 ? list.map(buildReview) : [el("p", { class: "muted" }, empty)]));
    fill("reviews-pending", pending, "Nothing waiting. To get one, open a live group and copy its review link for your client.");
    fill("reviews-approved", approved, "Nothing approved yet.");
    exportBtn.hidden = reviews.length === 0;
  }

  exportBtn.addEventListener("click", () => {
    const header = ["Name", "Project", "Rating", "Comment", "Status", "Date"];
    const rows = reviews.map((r) => [
      r.name,
      projectTitle(r.projectId),
      String(r.rating),
      r.comment,
      r.status,
      new Date(r.createdAt).toISOString(),
    ]);
    const csv = [header, ...rows].map((row) => row.map(toCsvField).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    el("a", { href: url, download: "reviews.csv" }).click();
    URL.revokeObjectURL(url);
  });

  return { refresh, render };
}
