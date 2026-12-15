import "./vivid-pulse.js";
import { getHomeSections } from "./content.js";
import { getImageUrl } from "./media.js";
import { auth, db } from "./firebase.js";
import { GoogleAuthProvider, signInWithPopup } from "https://www.gstatic.com/firebasejs/12.14.0/firebase-auth.js";
import { doc, serverTimestamp, setDoc } from "https://www.gstatic.com/firebasejs/12.14.0/firebase-firestore.js";

const $ = (id) => document.getElementById(id);
const message = $("landing-message");

function setMessage(text, good = false) {
  if (!message) return;
  message.textContent = text;
  message.style.color = good ? "#9be7ad" : "#ff9c9c";
}

function rememberEmail(email) {
  try {
    sessionStorage.setItem("vivid:signup-email", email);
  } catch {}
  window.location.href = "auth.html";
}

function wireForms() {
  document.querySelectorAll("[data-landing-email-form]").forEach((form) => {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const input = form.querySelector('input[type="email"]');
      const email = input?.value.trim() || "";
      if (!email || !input?.checkValidity()) {
        setMessage("Enter a valid email address.");
        input?.focus();
        return;
      }
      rememberEmail(email);
    });
  });

  document.querySelectorAll("[data-google-start]").forEach((button) => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      setMessage("Connecting to Google…", true);
      try {
        const credential = await signInWithPopup(auth, new GoogleAuthProvider());
        await setDoc(doc(db, "users", credential.user.uid), {
          displayName: credential.user.displayName || "",
          email: credential.user.email || null,
          provider: credential.user.providerData?.[0]?.providerId || "google.com",
          updatedAt: serverTimestamp(),
          createdAt: serverTimestamp()
        }, { merge: true });
        window.location.href = "home.html";
      } catch (error) {
        console.error(error);
        setMessage(
          error?.code === "auth/popup-blocked"
            ? "Your browser blocked the Google window. Allow popups and try again."
            : error?.code === "auth/popup-closed-by-user"
              ? "Google sign-in was cancelled."
              : "Google sign-in could not be completed. Try email instead."
        );
        button.disabled = false;
      }
    });
  });
}

function createPoster(item, index) {
  const title = item.title || item.name || "Untitled";
  const mediaType = item.media_type === "tv" ? "tv" : "movie";
  const link = document.createElement("a");
  link.className = "landing-poster";
  link.href = `title.html?id=${encodeURIComponent(item.id)}&type=${encodeURIComponent(mediaType)}`;
  link.setAttribute("aria-label", `View details for ${title}`);

  const image = document.createElement("img");
  image.src = getImageUrl(item.poster_path || item.backdrop_path, "w342");
  image.alt = title;
  image.loading = "lazy";
  image.decoding = "async";

  const rank = document.createElement("span");
  rank.className = "landing-rank";
  rank.setAttribute("aria-hidden", "true");
  rank.textContent = String(index + 1);

  const label = document.createElement("span");
  label.className = "landing-poster-title";
  label.textContent = title;

  link.append(image, rank, label);
  return link;
}

function showTrendingMessage(rail, text) {
  rail.replaceChildren();
  const empty = document.createElement("p");
  empty.className = "landing-trending-status";
  empty.setAttribute("role", "status");
  empty.textContent = text;
  rail.append(empty);
}

function createPosterWall(items) {
  const wall = $("landing-poster-wall");
  if (!wall) return;
  wall.replaceChildren();
  const artwork = items.filter(item => item.poster_path || item.backdrop_path);
  if (!artwork.length) return;
  // Match the six desktop CSS grid tracks. Previously only four columns
  // were populated, leaving two entire columns of empty hero background.
  const width = window.innerWidth;
  const count = width <= 640 ? 3 : width <= 900 ? 6 : 8;
  const rows = Math.min(6, Math.max(3, Math.ceil(artwork.length / count)));
  for (let columnIndex = 0; columnIndex < count; columnIndex += 1) {
    const column = document.createElement("div");
    column.className = "landing-poster-wall__column";
    column.dataset.direction = columnIndex % 2 ? "down" : "up";
    for (let rowIndex = 0; rowIndex < rows; rowIndex += 1) {
      const item = artwork[(rowIndex * count + columnIndex) % artwork.length];
      const card = document.createElement("div");
      card.className = "landing-poster-wall__card";
      const image = document.createElement("img");
      image.src = getImageUrl(item.poster_path || item.backdrop_path, "w342");
      image.alt = "";
      image.loading = rowIndex < 2 ? "eager" : "lazy";
      image.decoding = "async";
      if (rowIndex === 0) image.fetchPriority = "high";
      card.append(image);
      column.append(card);
    }
    // Duplicate the sequence so the vertical marquee loops without a visible jump.
    Array.from(column.children).forEach(card => column.append(card.cloneNode(true)));
    wall.append(column);
  }
  const sync = () => wall.classList.toggle("is-paused", document.hidden);
  document.addEventListener("visibilitychange", sync);
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(([entry]) => wall.classList.toggle("is-paused", !entry.isIntersecting || document.hidden), { threshold: 0.01 });
    observer.observe(wall);
  }
}

async function loadTrending() {
  const rail = $("landing-trending");
  if (!rail) return;

  try {
    // Build the hero wall from several live editorial feeds rather than one
    // small weekly-trending list: daily trends, fresh releases, upcoming films,
    // popular movies and popular series. Deduplicate before filling columns.
    const sections = await getHomeSections(
      ["trending", "newReleases", "upcoming", "popularMovies", "popularTv"],
      1
    );
    const seen = new Set();
    const wallItems = [];
    for (const key of ["trending", "newReleases", "upcoming", "popularMovies", "popularTv"]) {
      for (const item of sections[key]?.items || []) {
        const identity = String(item.media_type || "movie") + ":" + String(item.id || "");
        if (!item.id || seen.has(identity) || !(item.poster_path || item.backdrop_path)) continue;
        seen.add(identity);
        wallItems.push(item);
      }
    }

    const trendingItems = (sections.trending?.items || [])
      .filter(item => item.poster_path || item.backdrop_path);
    if (!wallItems.length) {
      showTrendingMessage(rail, "Trending titles are unavailable right now. You can still browse the full catalogue.");
      return;
    }

    rail.replaceChildren(...(trendingItems.length ? trendingItems : wallItems).slice(0, 6).map(createPoster));
    createPosterWall(wallItems);
  } catch (error) {
    console.warn("Landing discovery unavailable:", error);
    showTrendingMessage(rail, "We couldn't load trending titles. Please browse the full catalogue instead.");
  }
}

function wireFaq() {
  document.querySelectorAll(".landing-faq-q").forEach((button) => {
    button.addEventListener("click", () => {
      const item = button.closest(".landing-faq-item");
      if (!item) return;
      const open = item.classList.toggle("is-open");
      button.setAttribute("aria-expanded", String(open));
    });
  });
}

wireForms();
wireFaq();
void loadTrending();
