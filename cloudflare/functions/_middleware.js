const ADSENSE_PAGE_PATHS = new Set([
  "/home.html",
  "/discover.html",
  "/collection.html",
  "/for-you.html",
  "/anime.html",
  "/news.html"
]);
const BASE_CSP = "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'self'; form-action 'self' https://formspree.io; script-src 'self' https://challenges.cloudflare.com https://js.paystack.co https://www.gstatic.com https://www.google.com https://www.recaptcha.net https://apis.google.com https://cdn.jsdelivr.net https://unpkg.com https://www.youtube.com https://player.vimeo.com https://www.googletagmanager.com https://bancadeltempoidea.org https://esm.sh; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com; img-src 'self' data: blob: https:; font-src 'self' https://cdn.jsdelivr.net https://fonts.gstatic.com data:; connect-src 'self' https://*.livekit.cloud wss://*.livekit.cloud https://challenges.cloudflare.com https://api.github.com https://vivid-cinema-api.vercel.app https://api.themoviedb.org https://restcountries.com https://cdn.jsdelivr.net https://api.frankfurter.dev https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.gstatic.com https://firestore.googleapis.com https://firebaseml.googleapis.com https://firebaseinstallations.googleapis.com https://firebase.googleapis.com https://firebaseappcheck.googleapis.com https://content-firebaseappcheck.googleapis.com https://www.googleapis.com https://apis.google.com https://accounts.google.com https://www.google.com https://pagead2.googlesyndication.com https://googleads.g.doubleclick.net https://ep1.adtrafficquality.google https://ep2.adtrafficquality.google https://www.recaptcha.net https://vivid-cinema.firebaseapp.com https://*.firebaseio.com https://www.google-analytics.com https://region1.google-analytics.com https://analytics.google.com https://api.paystack.co https://js.paystack.co https://checkout.paystack.com https://iptv-org.github.io https://raw.githubusercontent.com https://dearbulut.github.io https://graphql.anilist.co https://app.nativenotify.com https://us-central1-vivid-cinema.cloudfunctions.net https://archive.org https://*.archive.org https://filmflux.app https://commons.wikimedia.org https://bancadeltempoidea.org https://esm.sh wss://tracker.openwebtorrent.com wss://tracker.webtorrent.dev wss://tracker.novage.com.ua; frame-src 'self' https://bancadeltempoidea.org https://challenges.cloudflare.com https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com https://geo.dailymotion.com https://rumble.com https://peer.tube https://framatube.org https://vaplayer.ru https://api.yenime.net https://vidsrc.sh https://vidsrc.cc https://vidlink.pro https://player.vidplus.to https://vivid-cinema.firebaseapp.com https://accounts.google.com https://apis.google.com https://www.google.com https://googleads.g.doubleclick.net https://tpc.googlesyndication.com https://checkout.paystack.com https://www.recaptcha.net https://vidapi.ru https://vidapi.me https://vidapi.to https://vidapi.bz https://vidapi.tw https://vidsrc2.ru https://vidsrc.ir https://vidking.net https://www.vidking.net https://vixsrc.to https://moviesapi.to https://vidsrc-embed.ru https://cinesrc.st https://vidfast.vc https://anixo.buzz https://anilink.cc https://ani.megaplay.su https://megaplay.buzz https://megavid.buzz https://megaflix.buzz https://bingeapi.st https://embedwave.cc https://embed.vidrift.net https://watch.embed-api.stream https://vidfast.to https://ezvidapi.com https://watch.embed-api.stream; media-src 'self' blob: https: vivid-media:; worker-src 'self' blob:; manifest-src 'self'; upgrade-insecure-requests";

function createNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function addNonceToScriptPolicy(policy, nonce) {
  const directives = String(policy || "").split(";").map(value => value.trim()).filter(Boolean);
  const scriptIndex = directives.findIndex(value => value.startsWith("script-src "));
  if (scriptIndex < 0) return null;
  if (!directives[scriptIndex].includes("'nonce-")) {
    directives[scriptIndex] += " 'nonce-" + nonce + "'";
  }
  if (!directives[scriptIndex].includes("'strict-dynamic'")) {
    directives[scriptIndex] += " 'strict-dynamic'";
  }
  return directives.join("; ");
}

export async function onRequest({ request, next }) {
  const url = new URL(request.url);
  if (request.method !== "GET" || !ADSENSE_PAGE_PATHS.has(url.pathname)) return next();

  const response = await next();
  const contentType = String(response.headers.get("content-type") || "").toLowerCase();
  if (!response.ok || !contentType.includes("text/html")) return response;

  const nonce = createNonce();
  // _headers has a 2,000-character per-line limit; attach the complete page policy here.
  const policy = addNonceToScriptPolicy(BASE_CSP, nonce);
  if (!policy) return response;

  const headers = new Headers(response.headers);
  headers.set("Content-Security-Policy", policy);
  // A nonce is unique per response; never let a cached HTML body outlive its header.
  headers.set("Cache-Control", "private, no-store");
  headers.delete("Content-Length");

  const nonceResponse = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
  return new HTMLRewriter()
    .on("script", {
      element(element) {
        element.setAttribute("nonce", nonce);
      }
    })
    .transform(nonceResponse);
}
