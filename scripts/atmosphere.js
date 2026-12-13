const reduceMotion=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const legacyPerformance=document.documentElement.classList.contains("vivid-performance-legacy");
document.body.classList.add("vivid-atmosphere");

/* Shared scroll glass — densify sticky chrome without touching page JS */
(function setupScrollGlass(){
  // Home has its own animation-frame topbar handler in script.js.
  // Avoid two independent listeners toggling the same class at different thresholds.
  const homeOwnsTopbar = document.body?.dataset.vividPage === "home";
  const navSelector = homeOwnsTopbar
    ? ".vivid-discovery-nav, .vivid-title-nav, .vivid-library-nav, .vivid-watch-nav"
    : ".vivid-topbar, .vivid-discovery-nav, .vivid-title-nav, .vivid-library-nav, .vivid-watch-nav";
  const navs = document.querySelectorAll(navSelector);
  let raf = 0;
  let previous = null;
  const update = () => {
    raf = 0;
    const on = window.scrollY > 16;
    if (on === previous) return;
    previous = on;
    navs.forEach((el) => el.classList.toggle("is-scrolled", on));
  };
  const requestUpdate = () => {
    if (!raf) raf = window.requestAnimationFrame(update);
  };
  update();
  window.addEventListener("scroll", requestUpdate, { passive: true });
})();

if(!legacyPerformance && !reduceMotion && window.matchMedia("(hover: hover) and (pointer: fine)").matches){
  let raf=0;
  window.addEventListener("pointermove",event=>{
    if(raf)return;
    raf=requestAnimationFrame(()=>{
      raf=0;
      document.body.style.setProperty("--vivid-atmosphere-x",event.clientX+"px");
      document.body.style.setProperty("--vivid-atmosphere-y",event.clientY+"px");
    });
  },{passive:true});
}

const revealSelector=[
  ".vivid-discovery-intro",
  ".vivid-discovery-results",
  ".vivid-collection-intro",
  ".vivid-collection-toolbar",
  ".vivid-library-header",
  ".vivid-library-tabs",
  ".account-card",
  ".vivid-title-section",
  ".vivid-watch-shell",
  ".landing-section"
].join(",");

function setupReveals(root=document){
  if(legacyPerformance || reduceMotion)return;
  const nodes=root.querySelectorAll?.(revealSelector)||[];
  if(!nodes.length)return;
  if(!("IntersectionObserver" in window)){
    nodes.forEach(node=>node.classList.add("is-visible"));
    return;
  }
  const observer=new IntersectionObserver(entries=>{
    entries.forEach(entry=>{
      if(entry.isIntersecting){
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      }
    });
  },{rootMargin:"0px 0px -8% 0px",threshold:.08});
  nodes.forEach(node=>{
    if(!node.classList.contains("vivid-reveal")){
      node.classList.add("vivid-reveal");
      observer.observe(node);
    }
  });
}
setupReveals();

function setupAmbientArtwork(){
  // Home already has a cinematic hero and dense poster catalogue. The fixed,
  // blurred poster collage adds substantial paint/GPU work without adding useful
  // information, so reserve this effect for lighter discovery surfaces.
  if(legacyPerformance || reduceMotion || document.body.matches(".vivid-title-page, .vivid-landing, .vivid-watch-page, .vivid-cinema-home") || document.body.dataset.vividPage === "home") return;
  const sources=()=>[...document.querySelectorAll("img[src]")].map(img=>img.currentSrc||img.src).filter(src=>/^https?:/i.test(src));
  let observer=null;
  const ensure=()=>{
    let host=document.querySelector(".vivid-ambient-art");
    // Once the collage has been populated, stop observing the whole document.
    // Checking this before collecting every image avoids repeated full-page scans
    // as catalogue cards and other dynamic content are inserted.
    if(host?.dataset.ready){
      observer?.disconnect();
      return;
    }
    const list=[...new Set(sources())].slice(0,18);
    if(!list.length)return;
    if(!host){
      host=document.createElement("div");
      host.className="vivid-ambient-art";
      host.setAttribute("aria-hidden","true");
      host.innerHTML='<div class="vivid-ambient-art-layer"></div><div class="vivid-ambient-art-layer"></div>';
      document.body.prepend(host);
    }
    host.dataset.ready="1";
    const layers=[...host.children];
    let index=0;
    const paint=()=>{
      const src=list[index%list.length];
      const next=layers[(index+1)%2];
      const current=layers[index%2];
      next.style.backgroundImage='url("'+src.replace(/"/g,"%22")+'")';
      next.classList.add("is-visible");
      current.classList.remove("is-visible");
      index++;
    };
    let rotationTimer = null;
    const stopRotation = () => {
      if (rotationTimer === null) return;
      window.clearInterval(rotationTimer);
      rotationTimer = null;
    };
    const syncRotation = () => {
      if (document.visibilityState === "hidden" || list.length < 2) {
        stopRotation();
        return;
      }
      if (rotationTimer === null) rotationTimer = window.setInterval(paint, 9000);
    };
    paint();
    syncRotation();
    document.addEventListener("visibilitychange", syncRotation);
    window.addEventListener("pagehide", stopRotation);
    window.addEventListener("pageshow", syncRotation);
    observer?.disconnect();
  };
  observer=new MutationObserver(ensure);
  ensure();
  if(!document.querySelector(".vivid-ambient-art[data-ready='1']")){
    observer.observe(document.body,{childList:true,subtree:true});
  }
}
setupAmbientArtwork();

if(!legacyPerformance && !reduceMotion && !document.body.matches(".vivid-cinema-home")){
  // Batch dynamic reveal scans once per frame. Home has no reveal targets, and
  // reduced-motion users should not pay for an observer that cannot reveal.
  const pendingRevealRoots=new Set();
  let revealFrame=0;
  const mutationObserver=new MutationObserver(records=>{
    for(const record of records){
      for(const node of record.addedNodes){
        if(node.nodeType===1)pendingRevealRoots.add(node);
      }
    }
    if(!pendingRevealRoots.size||revealFrame)return;
    revealFrame=requestAnimationFrame(()=>{
      revealFrame=0;
      for(const node of pendingRevealRoots)setupReveals(node);
      pendingRevealRoots.clear();
    });
  });
  mutationObserver.observe(document.body,{childList:true,subtree:true});
}

// Cross-document navigation transitions are handled by the CSS View Transitions
// API where supported. Leave navigation native elsewhere; never intercept taps
// or add a timer before assigning the next page.



/* Phase 5 — hero motion. No player API changes; only visual choreography around the existing iframe. */
(function setupHeroChoreography(){
  const hero=document.querySelector(".vivid-hero");
  const media=document.querySelector(".vivid-hero-media");
  const content=document.querySelector(".vivid-hero-content");
  const track=document.querySelector(".vivid-feature-track");
  if(!hero||!media)return;
  if(legacyPerformance || reduceMotion)return;
  let raf=0;
  const update=()=>{
    raf=0;
    const rect=hero.getBoundingClientRect();
    const h=Math.max(1,rect.height);
    const progress=Math.max(0,Math.min(1,-rect.top/(h*.72)));
    media.style.setProperty("--hero-progress",progress.toFixed(3));
    if(content && window.innerWidth>640){
      content.style.transform="translate3d(0,"+(progress*-22).toFixed(2)+"px,0)";
      content.style.opacity=String(1-Math.min(.16,progress*.16));
    }
    if(track && window.innerWidth>640){
      track.style.setProperty("--hero-scroll-shift","0px");
    }
  };
  const request=()=>{if(!raf)raf=requestAnimationFrame(update)};
  window.addEventListener("scroll",request,{passive:true});
  window.addEventListener("resize",request,{passive:true});
  request();
})();
