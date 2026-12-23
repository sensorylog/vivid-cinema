const ADSENSE_PAGE_PATH = "/news.html";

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
  if (request.method !== "GET" || url.pathname !== ADSENSE_PAGE_PATH) return next();

  const response = await next();
  const contentType = String(response.headers.get("content-type") || "").toLowerCase();
  if (!response.ok || !contentType.includes("text/html")) return response;

  const currentPolicy = response.headers.get("Content-Security-Policy");
  if (!currentPolicy) return response;

  const nonce = createNonce();
  const policy = addNonceToScriptPolicy(currentPolicy, nonce);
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
