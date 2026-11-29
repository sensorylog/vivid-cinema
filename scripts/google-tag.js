import { auth } from "./firebase.js";
const GOOGLE_ANALYTICS_ID = "G-TKXLVSEFL4";

async function loadGoogleTag() {
  try {
    if (typeof auth.authStateReady === "function") await auth.authStateReady();
    const user = auth.currentUser;
    if (user && !user.isAnonymous) {
      const token = await user.getIdTokenResult();
      if (token.claims?.isKids === true) {
        window.vividKidsMode = true;
        return;
      }
    }
  } catch (error) {
    // Kids Mode is explicitly marked by app-shell before optional telemetry
    // modules load. A transient token refresh error is not a Kids signal and
    // must not disable Google Analytics for all adult profiles.
    if (window.vividKidsMode === true) return;
    console.warn("Vivid Google Analytics profile refresh unavailable; using verified app-shell mode:", error);
  }
  if (window.vividKidsMode === true || window.__vividGtagLoaded) return;
  window.__vividGtagLoaded = true;
  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function(){ window.dataLayer.push(arguments); };
  window.gtag("js", new Date());
  window.gtag("config", GOOGLE_ANALYTICS_ID);
  const script = document.createElement("script");
  script.async = true;
  script.src = "https://www.googletagmanager.com/gtag/js?id=" + GOOGLE_ANALYTICS_ID;
  document.head.appendChild(script);
}
void loadGoogleTag();
