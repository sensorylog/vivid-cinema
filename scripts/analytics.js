import { getAnalytics, isSupported, logEvent, setAnalyticsCollectionEnabled } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-analytics.js";
import { app, auth } from "./firebase.js";

// Google tag loading is centralized in google-tag.js; this module handles Firebase Analytics events.

let analytics = null;

async function initAnalytics() {
  try {
    if (typeof auth.authStateReady === "function") await auth.authStateReady();
    const user = auth.currentUser;
    if (user && !user.isAnonymous) {
      const token = await user.getIdTokenResult();
      if (token.claims?.isKids === true) {
        window.vividKidsMode = true;
        return null;
      }
    }
    if (window.vividKidsMode === true || !(await isSupported())) return null;
    analytics = getAnalytics(app);
    setAnalyticsCollectionEnabled(analytics, true);
    return analytics;
  } catch (error) {
    if (window.vividKidsMode === true) return null;
    // A transient Firebase token error must not disable analytics for every
    // adult profile. app-shell establishes the Kids marker before this module
    // is loaded; only that explicit marker suppresses collection.
    console.warn("Vivid Analytics profile check unavailable; using verified app-shell mode:", error);
    try {
      if (!(await isSupported())) return null;
      analytics = getAnalytics(app);
      setAnalyticsCollectionEnabled(analytics, true);
      return analytics;
    } catch (analyticsError) {
      console.warn("Vivid Analytics unavailable:", analyticsError);
      return null;
    }
  }
}

const ready = initAnalytics();

async function track(name, params = {}) {
  if (window.vividKidsMode === true) return;
  const instance = analytics || await ready;
  if (!instance || window.vividKidsMode === true) return;
  try {
    logEvent(instance, name, {
      ...params,
      page_path: location.pathname
    });
  } catch (error) {
    console.debug("Analytics event skipped:", name, error);
  }
}

window.vividAnalytics = Object.freeze({ track, ready });

document.addEventListener("click", event => {
  const supportLink = event.target.closest?.('a[href]');
  if (supportLink) {
    try {
      const destination = new URL(supportLink.href, location.href);
      if (destination.pathname.endsWith("/donate.html")) {
        track("support_entry_click", {
          source: location.pathname,
          placement: supportLink.closest(".vivid-footer") ? "footer" :
            supportLink.closest(".vivid-native-more-menu") ? "mobile_more" :
            supportLink.closest(".vivid-sidebar,.vivid-desktop-nav") ? "navigation" :
            supportLink.closest(".vivid-support-feature") ? "home_feature" : "other"
        });
      }
    } catch {}
  }

  const card = event.target.closest?.("[data-id][data-type]");
  if (card) {
    track("content_click", {
      content_id: String(card.dataset.id),
      content_type: card.dataset.type,
      content_title: card.querySelector(".vivid-card-title,.movie-title")?.textContent?.trim() || undefined
    });
    return;
  }

  const discoveryCard = event.target.closest?.(".vivid-discovery-card,.vivid-search-result");
  if (discoveryCard) {
    track("content_click", { content_title: discoveryCard.querySelector("strong,.vivid-card-title")?.textContent?.trim() || undefined, destination: discoveryCard.getAttribute("href") || undefined });
    return;
  }

  const loadMore = event.target.closest?.("[data-load-section],#load-more,#collection-more");
  if (loadMore) track("load_more", { section: loadMore.dataset.loadSection || "similar" });

  const watch = event.target.closest?.("#hero-watch,[data-watch],#stream-button,.stream-button");
  if (watch) track("stream_click", { source: location.pathname });
});

document.addEventListener("submit", event => {
  const form = event.target;
  if (form.matches?.("[data-landing-email-form]")) track("signup_start", { method: "email" });
  else if (form.matches?.("#signup-form")) track("signup_submit", { method: "email" });
  else if (form.matches?.("#login-form")) track("login_submit", { method: "email" });
});

document.addEventListener("input", event => {
  const input = event.target;
  if (!input.matches?.("#search-input")) return;
  const query = input.value.trim();
  if (query.length >= 3) {
    clearTimeout(input.__vividAnalyticsTimer);
    input.__vividAnalyticsTimer = setTimeout(() => track("search", { search_term: query.slice(0, 100) }), 700);
  }
});
