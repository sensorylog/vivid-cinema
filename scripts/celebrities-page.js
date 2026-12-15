import { tmdb } from "./tmdb.js";
import { getImageUrl } from "./media.js";
import { escapeHtml, getErrorMessage } from "./utils.js";

const grid = document.getElementById("celebrity-grid");
function renderPeople(people) {
  const usable = (Array.isArray(people) ? people : []).filter(person => person && person.id && person.name);
  if (!usable.length) {
    grid.innerHTML = '<div class="vivid-directory-state"><strong>No people to show yet.</strong>Try again in a moment.</div>';
    return;
  }
  grid.innerHTML = usable.map(person => {
    const knownFor = (person.known_for || []).map(item => item.title || item.name).filter(Boolean).slice(0,2).join(" · ");
    const role = (person.known_for_department || "Film & television").replace(/</g,"&lt;").replace(/>/g,"&gt;");
    return '<a class="vivid-directory-card" href="person.html?id='+encodeURIComponent(person.id)+'"><img src="'+getImageUrl(person.profile_path,"w342")+'" alt="'+escapeHtml(person.name)+'" loading="lazy" decoding="async"><span class="vivid-directory-card-copy"><strong>'+escapeHtml(person.name)+'</strong><small>'+escapeHtml(role)+(knownFor?' · '+escapeHtml(knownFor):'')+'</small></span></a>';
  }).join("");
}
async function init() {
  try {
    const data = await tmdb("person/popular", { page: 1 });
    renderPeople(data?.results || []);
  } catch (error) {
    grid.innerHTML = '<div class="vivid-directory-state"><strong>Popular people are unavailable right now.</strong>'+escapeHtml(getErrorMessage(error))+'</div>';
  }
}
void init();
