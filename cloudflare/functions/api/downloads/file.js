const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer"
};

function json(status, payload) {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}

export async function onRequest({ request, env }) {
  if (!["GET", "HEAD"].includes(request.method)) return json(405, { error: "Method not allowed." });
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return json(403, { error: "Cross-origin requests are not allowed." });
  const token = new URL(request.url).searchParams.get("token") || "";
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) return json(400, { error: "A valid download token is required." });
  let base;
  try { base = new URL(String(env?.VIVID_DOWNLOAD_CONTROL_URL || "")); } catch { return json(503, { error: "The download service is not configured." }); }
  if (base.protocol !== "https:" || base.username || base.password) return json(503, { error: "The download service is not configured." });

  try {
    const headers = new Headers();
    const range = request.headers.get("Range");
    if (range) headers.set("Range", range);
    const upstream = await fetch(new URL("/v2/file/" + encodeURIComponent(token), base), {
      method: request.method,
      headers,
      redirect: "manual",
      cache: "no-store",
      signal: request.signal
    });
    const responseHeaders = new Headers();
    for (const name of ["Content-Type", "Content-Length", "Content-Disposition", "Accept-Ranges", "Content-Range", "Cache-Control", "ETag", "Last-Modified"]) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    responseHeaders.set("Cache-Control", "private, no-store");
    responseHeaders.set("X-Content-Type-Options", "nosniff");
    responseHeaders.set("Referrer-Policy", "no-referrer");
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch {
    return json(503, { error: "The download service is temporarily unavailable." });
  }
}
