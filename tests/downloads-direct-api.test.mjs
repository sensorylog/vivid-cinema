import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../cloudflare/functions/api/downloads/direct.js";
const originalFetch=globalThis.fetch;
test("direct download proxy preserves byte ranges and returns an attachment",async()=>{
  let requestHeaders;
  globalThis.fetch=async(url,options)=>{assert.equal(String(url),"https://upload.wikimedia.org/wikipedia/commons/a/a0/open-video.mp4");requestHeaders=options.headers;return new Response("data",{status:206,headers:{"Content-Length":"4","Content-Range":"bytes 0-3/10","Accept-Ranges":"bytes"}});};
  try{const request=new Request("https://vivid-cinema.pages.dev/api/downloads/direct?url="+encodeURIComponent("https://upload.wikimedia.org/wikipedia/commons/a/a0/open-video.mp4")+"&filename=Open%20Video.mp4",{headers:{Range:"bytes=0-3"}});const response=await onRequest({request});assert.equal(response.status,206);assert.equal(requestHeaders.get("Range"),"bytes=0-3");assert.match(response.headers.get("Content-Disposition"),/attachment/);assert.equal(response.headers.get("Content-Range"),"bytes 0-3/10");assert.equal(await response.text(),"data");}
  finally{globalThis.fetch=originalFetch;}
});
test("direct download proxy rejects unapproved hosts and non-video paths",async()=>{
  globalThis.fetch=async()=>{throw new Error("Fetch must not run for rejected URLs");};
  try{const badHost=new Request("https://vivid-cinema.pages.dev/api/downloads/direct?url="+encodeURIComponent("https://files.example.test/movie.mp4"));assert.equal((await onRequest({request:badHost})).status,400);const badType=new Request("https://vivid-cinema.pages.dev/api/downloads/direct?url="+encodeURIComponent("https://upload.wikimedia.org/wikipedia/commons/a/a0/file.pdf"));assert.equal((await onRequest({request:badType})).status,400);}
  finally{globalThis.fetch=originalFetch;}
});

test("direct download proxy accepts additional video containers from approved hosts", async () => {
  globalThis.fetch = async (url, options) => {
    assert.equal(String(url), "https://upload.wikimedia.org/wikipedia/commons/a/a0/open-video.mkv");
    assert.equal(options.headers.get("Range"), "bytes=0-9");
    return new Response("mkv-data", { status: 206, headers: { "Content-Range": "bytes 0-7/20" } });
  };
  try {
    const request = new Request("https://vivid-cinema.pages.dev/api/downloads/direct?url=" +
      encodeURIComponent("https://upload.wikimedia.org/wikipedia/commons/a/a0/open-video.mkv"), { headers: { Range: "bytes=0-9" } });
    const response = await onRequest({ request });
    assert.equal(response.status, 206);
    assert.equal(await response.text(), "mkv-data");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
