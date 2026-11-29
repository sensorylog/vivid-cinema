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

function makeHero(item) {
  const section = document.createElement("section");
  section.className = "vivid-kids-hero";
  const link = document.createElement("a");
  link.className = "vivid-kids-hero-link";
  link.href = "title.html?id=" + encodeURIComponent(item.id) + "&type=" + (item.media_type === "tv" ? "tv" : "movie");
  const image = document.createElement("img");
  image.className = "vivid-kids-hero-art";
  image.alt = "";
  image.loading = "eager";
  image.decoding = "async";
  image.src = item.backdrop_path
    ? "https://image.tmdb.org/t/p/w1280" + item.backdrop_path
    : item.poster_path ? "https://image.tmdb.org/t/p/w780" + item.poster_path : "icons/vivid-icon.svg";
  const copy = document.createElement("span");
  copy.className = "vivid-kids-hero-copy";
  const kicker = document.createElement("small");
  kicker.textContent = "PICKED FOR YOUR ADVENTURE";
  const title = document.createElement("strong");
  title.textContent = item.title || "Your next adventure";
  const overview = document.createElement("span");
  overview.textContent = String(item.overview || "A new story is waiting to be discovered.").slice(0, 180);
  const action = document.createElement("span");
  action.className = "vivid-kids-hero-action";
  action.textContent = "Explore story";
  copy.append(kicker, title, overview, action);
  link.append(image, copy);
  section.append(link);
  return section;
}

function makeShelf(label, description, items, ranked = false) {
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
  items.forEach((item, index) => {
    const card = makeCard(item);
    if (ranked) card.dataset.rank = String(index + 1);
    rail.append(card);
  });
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
  const routeSegment = location.pathname.split("/").filter(Boolean).pop() || "home.html";
  const page = routeSegment.toLowerCase().endsWith(".html") ? routeSegment.toLowerCase() : routeSegment.toLowerCase() + ".html";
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
    ["kidsFamily", "Top 10 Kids on Vivid", "The most-loved family and animation picks for your age group", 10],
    ["animatedHijinks", "Animated adventures", "Colourful worlds, funny characters and imaginative journeys"],
    ["familyMovieNight", "Family movie night", "Big-hearted movies and series to enjoy together"],
    ["fantasyAdventures", "Fantasy journeys", "Magical places, brave explorers and imaginative quests"],
    ["comedy", "Funny stories", "Light-hearted laughs and playful characters"],
    ["sciFiThrillers", "Space and discovery", "Curious worlds, friendly robots and big ideas"]
  ];
  const shelves = await Promise.all(categories.map(async ([key, title, description, limit]) => {
    try {
      const result = await getCuratedPage(key, 1);
      const safeItems = Array.isArray(result.items) ? result.items : [];
      return { shelf: makeShelf(title, description, limit ? safeItems.slice(0, limit) : safeItems, Boolean(limit)), items: safeItems };
    } catch (error) {
      console.warn("Kids catalogue shelf unavailable:", key, error);
      return { shelf: makeShelf(title, description, []), items: [] };
    }
  }));
  loading.remove();
  const featured = shelves[0]?.items?.[0];
  if (featured) root.insertBefore(makeHero(featured), shelves[0].shelf);
  shelves.forEach(entry => root.append(entry.shelf));
  document.documentElement.dataset.vividProfileGate = "ready";
  document.documentElement.dataset.vividKidsHomeReady = "true";
}

window.addEventListener("vivid:kids-profile-ready", event => { void mountKidsHome(event.detail || {}); });
if (window.vividKidsProfileReady === true) void mountKidsHome(window.vividKidsProfile || {});
