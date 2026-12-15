import { tmdbApi } from "./tmdb.js";
import { getImageUrl, getMediaUrl, normalizeResults } from "./media.js";
import { escapeHtml, getErrorMessage } from "./utils.js";

function render(target, items) {
  if (!target) return;
  const list = normalizeResults(items || []).slice(0,10);
  if (!list.length) {
    target.innerHTML = '<div class="vivid-directory-state"><strong>No titles to show yet.</strong>Try again in a moment.</div>';
    return;
  }
  target.innerHTML = list.map(item => '<a class="vivid-directory-card" href="'+getMediaUrl(item)+'"><img src="'+getImageUrl(item.poster_path,"w342")+'" alt="'+escapeHtml(item.title)+'" loading="lazy" decoding="async"><span class="vivid-directory-card-copy"><strong>'+escapeHtml(item.title)+'</strong><small>★ '+Number(item.vote_average||0).toFixed(1)+' · '+escapeHtml(item.year||"")+'</small></span></a>').join("");
}
async function init() {
  const movies=document.getElementById("awards-movies"), tv=document.getElementById("awards-tv");
  try {
    const [movieData,tvData]=await Promise.all([tmdbApi.topRatedMovies(1),tmdbApi.topRatedTv(1)]);
    render(movies,movieData?.results||[]);
    render(tv,tvData?.results||[]);
  } catch(error) {
    const message=escapeHtml(getErrorMessage(error));
    if(movies)movies.innerHTML='<div class="vivid-directory-state"><strong>Top-rated titles are unavailable.</strong>'+message+'</div>';
    if(tv)tv.innerHTML='<div class="vivid-directory-state"><strong>Top-rated titles are unavailable.</strong>'+message+'</div>';
  }
}
void init();
