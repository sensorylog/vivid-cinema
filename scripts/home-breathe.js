import { getImageUrl } from "./media.js";

const rail = document.getElementById("trending-rail");
const art = document.querySelector(".vivid-home-tv-art");
const title = document.querySelector(".vivid-home-tv-title");
const meta = document.querySelector(".vivid-home-tv-meta");

let items = [];
let index = 0;
let timer = null;
const legacyPerformance = document.documentElement.classList.contains("vivid-performance-legacy");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let artVisible = Boolean(art) && !("IntersectionObserver" in window);
let liveAnimations = [];


function collectTrending() {
  if (!rail) return [];
  return [...rail.querySelectorAll(".vivid-card")].map((card) => {
    const image = card.querySelector(".vivid-card-media img");
    const name = card.querySelector(".vivid-card-title");
    const sub = card.querySelector(".vivid-card-sub");
    return {
      src: image?.currentSrc || image?.src || "",
      title: name?.textContent?.trim() || "Trending now",
      meta: sub?.textContent?.trim() || "Trending on Vivid"
    };
  }).filter((item) => item.src);
}

function showTrendingItem(item) {
  if (!item || !art || !title || !meta) return;
  art.classList.remove("is-changing");
  title.classList.remove("is-changing");
  art.src = item.src;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  window.requestAnimationFrame(() => {
    art.classList.add("is-changing");
    title.classList.add("is-changing");
  });
  art.alt = "";
  title.textContent = item.title;
  meta.textContent = item.meta;
}

function stopAmbientRotation() {
  if (!timer) return;
  window.clearInterval(timer);
  timer = null;
}

function syncAmbientRotation() {
  if (legacyPerformance || reduceMotion || !art || !artVisible || document.hidden) {
    stopAmbientRotation();
    return;
  }
  if (timer) return;
  timer = window.setInterval(() => {
    if (document.hidden || !artVisible) return;
    const latest = collectTrending();
    if (latest.length) items = latest;
    if (!items.length) return;
    showTrendingItem(items[index % items.length]);
    index = (index + 1) % items.length;
  }, 4200);
}

if (art && "IntersectionObserver" in window) {
  artVisible = false;
  const artObserver = new IntersectionObserver(entries => {
    artVisible = entries.some(entry => entry.isIntersecting);
    syncAmbientRotation();
  }, { threshold: 0.05 });
  artObserver.observe(art);
}
document.addEventListener("visibilitychange", syncAmbientRotation);

function refreshTrending(sourceItems) {
  const next=Array.isArray(sourceItems)?sourceItems.filter(item=>item?.backdrop_path||item?.poster_path).map(item=>({src:getImageUrl(item.backdrop_path||item.poster_path,"w780"),title:item.title||item.name||"Trending now",meta:(item.year||"Now")+" · "+(item.media_type==="tv"?"Series":"Movie")})):collectTrending();
  if(!next.length)return;items=next;index%=items.length;showTrendingItem(items[index]);index=(index+1)%items.length;
  syncAmbientRotation();
}



// Reuse Home's trending catalogue response for ambient artwork.
window.addEventListener("vivid:home-trending-ready",event=>refreshTrending(event.detail));
// If this enhancement module was deferred until after the catalogue event, use the rendered rail.
refreshTrending();
