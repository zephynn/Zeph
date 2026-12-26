import "./style.css";
import "./lib/liquidGlass";
import { openLightbox } from "./lib/lightbox";
import { fetchPortfolio, itemThumb, type PortfolioItem, type Project } from "./lib/portfolio";
import { fetchReviews, submitReview, type Review } from "./lib/reviews";

const yearEl = document.getElementById("year")!;
yearEl.textContent = String(new Date().getFullYear());

const rootEl = document.getElementById("project-root")!;

const slug = decodeURIComponent(location.pathname.split("/").filter(Boolean).pop() ?? "");

function renderStars(rating: number): string {
  return "★".repeat(rating) + "☆".repeat(5 - rating);
}

function formatDate(timestamp: number): string {
  return new Date(timestamp).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

const text = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, content: string) => {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = content;
  return el;
};

function buildGalleryItem(items: PortfolioItem[], index: number, groupTitle: string): HTMLElement {
  const item = items[index];
  const button = document.createElement("button");
  button.type = "button";
  button.className = "gallery__item";
  const kind = { image: "image", youtube: "video", model: "3D model" }[item.type];
  button.setAttribute("aria-label", `Open ${kind} ${index + 1}${item.caption ? `: ${item.caption}` : ""}`);

  const thumb = document.createElement("span");
  thumb.className = "gallery__thumb";
  const img = document.createElement("img");
  img.src = itemThumb(item);
  img.alt = "";
  img.loading = index < 6 ? "eager" : "lazy";
  thumb.appendChild(img);
  if (item.type === "youtube") {
    thumb.insertAdjacentHTML(
      "beforeend",
      `<span class="gallery__play"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5L18.5 12L8 18.5V5.5Z" fill="currentColor" /></svg></span>`,
    );
  }
  if (item.type === "model") thumb.appendChild(text("span", "gallery__badge", "3D"));
  button.appendChild(thumb);
  if (item.caption) button.appendChild(text("span", "gallery__caption", item.caption));
  button.addEventListener("click", () => openLightbox(items, index, groupTitle));
  return button;
}

function buildDetail(project: Project): HTMLElement {
  const article = document.createElement("article");
  article.className = "project-detail";
  article.appendChild(text("h1", "project-detail__title", project.title));

  const paragraphs = (project.detail || project.description).split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  for (const paragraph of paragraphs) article.appendChild(text("p", "project-detail__body", paragraph));

  if (project.url) {
    const link = text("a", "project-detail__link", "Visit project");
    link.href = project.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    article.appendChild(link);
  }

  if (project.items.length > 0) {
    const gallery = document.createElement("div");
    gallery.className = "gallery";
    gallery.append(...project.items.map((_, i) => buildGalleryItem(project.items, i, project.title)));
    article.appendChild(gallery);
  } else if (project.image) {
    const cover = document.createElement("img");
    cover.className = "project-detail__cover";
    cover.src = project.image;
    cover.alt = project.title;
    article.appendChild(cover);
  }

  const contact = text("a", "project-detail__link", "Want something like this? Contact me");
  contact.href = "/portfolio#contact";
  article.appendChild(contact);
  return article;
}

void fetchPortfolio().then((portfolio) => {
  const project = portfolio?.projects.find((p) => p.slug === slug);

  if (!project) {
    const message = portfolio ? "Couldn't find that project." : "Couldn't load this project. Try refreshing the page.";
    rootEl.replaceChildren(text("p", "project-not-found", message));
    return;
  }

  document.title = `${project.title} — zephyn`;
  rootEl.replaceChildren(buildDetail(project));

  // An empty "No reviews yet" looks worse than no section at all, so reviews
  // only show once there are some, or on the ?review link sent to a client.
  const invited = new URLSearchParams(location.search).has("review");
  void fetchReviews(project.slug).then((reviews) => {
    if (reviews.length > 0 || invited) renderReviews(project, reviews, invited);
  });
});

function renderReviews(project: Project, reviews: Review[], invited: boolean) {
  rootEl.insertAdjacentHTML(
    "beforeend",
    `
    <section class="reviews-section" aria-labelledby="reviews-heading">
      <h2 class="reviews-heading" id="reviews-heading">Reviews</h2>
      <div id="reviews-list" class="reviews-list"></div>

      <details class="review-details" ${invited ? "open" : ""}>
        <summary>Leave a review</summary>
        <form id="review-form" class="review-form">
          <label class="review-form__field">
            <span>Name</span>
            <input type="text" name="name" maxlength="60" required />
          </label>

          <label class="review-form__field">
            <span>Rating</span>
            <select name="rating" required>
              <option value="5">★★★★★ (5)</option>
              <option value="4">★★★★☆ (4)</option>
              <option value="3">★★★☆☆ (3)</option>
              <option value="2">★★☆☆☆ (2)</option>
              <option value="1">★☆☆☆☆ (1)</option>
            </select>
          </label>

          <label class="review-form__field">
            <span>Comment</span>
            <textarea name="comment" maxlength="600" rows="4" required></textarea>
          </label>

          <label class="review-form__honeypot" aria-hidden="true">
            Website
            <input type="text" name="website" tabindex="-1" autocomplete="off" />
          </label>

          <button type="submit" class="review-form__submit">Submit review</button>
          <p class="review-form__status" id="review-form-status" role="status"></p>
        </form>
      </details>
    </section>
  `,
  );

  const reviewsListEl = document.getElementById("reviews-list")!;

  // Built with createElement/textContent rather than innerHTML — review name
  // and comment are visitor-submitted, so they must never be parsed as HTML.
  for (const review of reviews) {
    const card = document.createElement("div");
    card.className = "review-card";

    const top = document.createElement("div");
    top.className = "review-card__top";

    const name = document.createElement("span");
    name.className = "review-card__name";
    name.textContent = review.name;

    const stars = document.createElement("span");
    stars.className = "review-card__stars";
    stars.setAttribute("aria-label", `${review.rating} out of 5 stars`);
    stars.textContent = renderStars(review.rating);

    top.append(name, stars);

    const comment = document.createElement("p");
    comment.className = "review-card__comment";
    comment.textContent = review.comment;

    const date = document.createElement("span");
    date.className = "review-card__date";
    date.textContent = formatDate(review.createdAt);

    card.append(top, comment, date);
    reviewsListEl.appendChild(card);
  }

  const formEl = document.getElementById("review-form") as HTMLFormElement;
  const statusEl = document.getElementById("review-form-status")!;

  formEl.addEventListener("submit", (event) => {
    event.preventDefault();
    const formData = new FormData(formEl);

    statusEl.textContent = "Submitting…";
    statusEl.className = "review-form__status";

    void submitReview({
      projectId: project.slug,
      name: String(formData.get("name") ?? ""),
      rating: Number(formData.get("rating")),
      comment: String(formData.get("comment") ?? ""),
      website: String(formData.get("website") ?? ""),
    }).then((result) => {
      if (result.ok) {
        statusEl.textContent = "Thanks! Your review is pending approval.";
        statusEl.className = "review-form__status review-form__status--ok";
        formEl.reset();
      } else {
        statusEl.textContent = result.error ?? "Something went wrong.";
        statusEl.className = "review-form__status review-form__status--error";
      }
    });
  });
}
