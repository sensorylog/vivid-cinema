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
    // Fail closed: do not initialize third-party analytics if profile mode
    // cannot be verified for a signed-in session.
    if (auth.currentUser) return;
    console.warn("Vivid Google Analytics stayed disabled because auth could not be verified.", error);
    return;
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
