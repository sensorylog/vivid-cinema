import { getCuratedPage } from "./content.js";

const AGE_LABELS = {
  little: "Little Kids",
  younger: "Younger Kids",
  older: "Older Kids",
  teens: "Teens"
};

function makeCard(item) {
  const link = document.createElement("a");
  link.className = "vivid-kids-card";
  link.href = "title.html?id=" + encodeURIComponent(item.id) + "&type=" + (item.media_type === "tv" ? "tv" : "movie");
  const image = document.createElement("img");
  image.loading = "lazy";
  image.alt = "";
  image.src = item.poster_path ? "https://image.tmdb.org/t/p/w342" + item.poster_path : "icons/vivid-icon.svg";
  const copy = document.createElement("span");
  copy.className = "vivid-kids-card-copy";
  const title = document.createElement("strong");
  title.textContent = item.title || "A story to discover";
  const meta = document.createElement("small");
  meta.textContent = item.media_type === "tv" ? "Series" : "Movie";
  copy.append(title, meta);
  link.append(image, copy);
  return link;
}

function makeShelf(label, description, items) {
  const section = document.createElement("section");
  section.className = "vivid-kids-shelf";
  const heading = document.createElement("div");
  heading.className = "vivid-kids-shelf-heading";
  const title = document.createElement("h2");
  title.textContent = label;
  const copy = document.createElement("p");
  copy.textContent = description;
  heading.append(title, copy);
  const rail = document.createElement("div");
  rail.className = "vivid-kids-rail";
  items.forEach(item => rail.append(makeCard(item)));
  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "vivid-kids-empty";
    empty.textContent = "New stories are on their way. Check back soon!";
    rail.append(empty);
  }
  section.append(heading, rail);
  return section;
}

async function mountKidsHome(policy = {}) {
  const page = location.pathname.split("/").filter(Boolean).pop() || "home.html";
  if (window.__vividKidsHomeMounted || page !== "home.html") return;
  window.__vividKidsHomeMounted = true;
  document.documentElement.dataset.vividKids = "true";
  const main = document.querySelector("main");
  if (!main) return;
  const root = document.createElement("div");
  root.className = "vivid-kids-catalogue";
  [...main.children].forEach(node => { node.hidden = true; });
  document.querySelectorAll("footer, [data-vivid-share]").forEach(node => { node.hidden = true; });
  document.querySelectorAll(".vivid-mobile-nav a[href='discover.html'], .vivid-mobile-nav a[href='news.html'], .vivid-mobile-nav a[href='downloads.html'], .vivid-mobile-nav a[data-search-trigger]").forEach(node => node.remove());
  const age = AGE_LABELS[policy.ageBand] || AGE_LABELS.younger;
  const intro = document.createElement("section");
  intro.className = "vivid-kids-welcome";
  const eyebrow = document.createElement("small");
  eyebrow.textContent = age.toUpperCase() + " · YOUR STORY SPACE";
  const heading = document.createElement("h1");
  heading.textContent = "Big adventures start here.";
  const copy = document.createElement("p");
  copy.textContent = "A world of family stories and animated adventures, selected for this profile.";
  intro.append(eyebrow, heading, copy);
  root.append(intro);
  const loading = document.createElement("p");
  loading.className = "vivid-kids-loading";
  loading.textContent = "Finding your next adventure…";
  root.append(loading);
  main.prepend(root);
  const categories = [
    ["kidsFamily", "Animated adventures", "Colourful worlds, imaginative journeys and family-friendly stories."],
    ["familyMovieNight", "Family favourites", "Stories selected for a shared movie night."],
    ["fantasyAdventures", "Fantasy journeys", "Magical places, brave explorers and imaginative quests."]
  ];
  const shelves = await Promise.all(categories.map(async ([key, title, description]) => {
    try {
      const result = await getCuratedPage(key, 1);
      return makeShelf(title, description, result.items || []);
    } catch (error) {
      console.warn("Kids catalogue shelf unavailable:", key, error);
      return makeShelf(title, description, []);
    }
  }));
  loading.remove();
  shelves.forEach(shelf => root.append(shelf));
}

window.addEventListener("vivid:kids-profile-ready", event => { void mountKidsHome(event.detail || {}); });
if (window.vividKidsProfileReady === true) void mountKidsHome(window.vividKidsProfile || {});
