import assert from "node:assert/strict";
import test from "node:test";
import { GopeedClient, GopeedApiError } from "./gopeed-client.mjs";

function response(data, status = 200, code = 0) {
  return new Response(JSON.stringify({ code, msg: code === 0 ? "success" : "failed", data }), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

test("resolves a magnet and creates a task with exactly one selected file", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith("/api/v1/resolve")) {
      return response({
        id: "resolved-1",
        res: { name: "Example", hash: "a".repeat(40), size: 300, files: [
          { name: "sample.txt", path: "Example/sample.txt", size: 100 },
          { name: "episode-01.mkv", path: "Example/episode-01.mkv", size: 200 }
        ] }
      });
    }
    if (String(url).endsWith("/api/v1/tasks")) return response("task-1");
    if (String(url).endsWith("/api/v1/tasks/task-1")) {
      return response({
        id: "task-1",
        status: "running",
        meta: {
          opts: { selectFiles: [1], path: "/app/Downloads/vivid/job-1", skipAutoCategorize: true },
          res: { files: [
            { name: "sample.txt", path: "Example/sample.txt", size: 100 },
            { name: "episode-01.mkv", path: "Example/episode-01.mkv", size: 200 }
          ] }
        }
      });
    }
    throw new Error("Unexpected URL " + url);
  };
  const client = new GopeedClient({ baseUrl: "http://gopeed:9999", token: "private-token", fetchImpl });
  const resolved = await client.resolveMagnet("magnet:?xt=urn:btih:" + "a".repeat(40));
  const created = await client.createSingleFileTask(resolved, 1, { outputDir: "/app/Downloads/vivid/job-1" });

  assert.equal(created.id, "task-1");
  assert.equal(created.selectedFileIndex, 1);
  assert.deepEqual(JSON.parse(calls[1].init.body), { rid: "resolved-1", opts: { selectFiles: [1], path: "/app/Downloads/vivid/job-1", skipAutoCategorize: true } });
  assert.ok(calls.every(call => call.init.headers["X-Api-Token"] === "private-token"));
});

test("rejects an invalid index before creating a Gopeed task", async () => {
  let createCalled = false;
  const fetchImpl = async url => {
    if (String(url).endsWith("/api/v1/resolve")) {
      return response({ id: "resolved-2", res: { files: [{ name: "episode.mkv", size: 20 }] } });
    }
    createCalled = true;
    return response("unexpected");
  };
  const client = new GopeedClient({ baseUrl: "http://gopeed:9999", token: "token", fetchImpl });
  const resolved = await client.resolveMagnet("magnet:?xt=urn:btih:" + "b".repeat(40));
  await assert.rejects(() => client.createSingleFileTask(resolved, 1), error =>
    error instanceof GopeedApiError && error.code === "invalid-file-selection");
  assert.equal(createCalled, false);
});

test("deletes a task when Gopeed does not confirm the exact selection", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const address = String(url);
    calls.push({ address, method: init.method || "GET" });
    if (address.endsWith("/api/v1/resolve")) {
      return response({ id: "resolved-3", res: { files: [{ name: "movie.mkv", path: "movie.mkv", size: 50 }] } });
    }
    if (address.endsWith("/api/v1/tasks") && init.method === "POST") return response("task-3");
    if (address.endsWith("/api/v1/tasks/task-3") && (init.method || "GET") === "GET") {
      return response({ id: "task-3", meta: { opts: { selectFiles: [0, 1], path: "/app/Downloads/vivid/job-3", skipAutoCategorize: true }, res: { files: [{ name: "movie.mkv", size: 50 }] } } });
    }
    if (address.endsWith("/api/v1/tasks/task-3") && init.method === "DELETE") return response(null);
    throw new Error("Unexpected URL " + address);
  };
  const client = new GopeedClient({ baseUrl: "http://gopeed:9999", token: "token", fetchImpl });
  const resolved = await client.resolveMagnet("magnet:?xt=urn:btih:" + "c".repeat(40));
  await assert.rejects(() => client.createSingleFileTask(resolved, 0, { outputDir: "/app/Downloads/vivid/job-3" }), error =>
    error instanceof GopeedApiError && error.code === "file-selection-not-confirmed");
  assert.ok(calls.some(call => call.method === "DELETE"));
});

test("rejects non-magnet input", async () => {
  const client = new GopeedClient({ baseUrl: "http://gopeed:9999", token: "token", fetchImpl: async () => response({}) });
  await assert.rejects(() => client.resolveMagnet("https://example.com/file.torrent"), error =>
    error instanceof GopeedApiError && error.code === "invalid-magnet");
});

test("rejects an output path that attempts traversal", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(String(url));
    if (String(url).endsWith("/api/v1/resolve")) {
      return response({ id: "resolved-4", res: { files: [{ name: "movie.mkv", size: 80 }] } });
    }
    return response("unexpected");
  };
  const client = new GopeedClient({ baseUrl: "http://gopeed:9999", token: "token", fetchImpl });
  const resolved = await client.resolveMagnet("magnet:?xt=urn:btih:" + "d".repeat(40));
  await assert.rejects(() => client.createSingleFileTask(resolved, 0, { outputDir: "/app/Downloads/../outside" }), error =>
    error instanceof GopeedApiError && error.code === "invalid-output-directory");
  assert.equal(calls.filter(url => url.endsWith("/api/v1/tasks")).length, 0);
});

test("strips untrusted magnet trackers and external source URLs", async () => {
  let submittedUrl = "";
  const fetchImpl = async (url, init) => {
    if (String(url).endsWith("/api/v1/resolve")) {
      submittedUrl = JSON.parse(init.body).req.url;
      return response({ id: "resolved-safe", res: { files: [{ name: "movie.mkv", path: "Movie/movie.mkv", size: 100 }] } });
    }
    throw new Error("Unexpected URL " + url);
  };
  const client = new GopeedClient({ baseUrl: "http://gopeed:9999", token: "token", fetchImpl });
  await client.resolveMagnet(
    "magnet:?xt=urn:btih:" + "e".repeat(40) +
    "&dn=../unsafe%3Aname" +
    "&tr=" + encodeURIComponent("udp://127.0.0.1:9999/announce") +
    "&tr=" + encodeURIComponent("udp://tracker.opentrackr.org:1337/announce") +
    "&xs=" + encodeURIComponent("http://169.254.169.254/latest/meta-data/")
  );
  assert.ok(!submittedUrl.includes("127.0.0.1"));
  assert.ok(!submittedUrl.includes("169.254.169.254"));
  assert.ok(submittedUrl.includes(encodeURIComponent("udp://tracker.opentrackr.org:1337/announce")));
  assert.ok(!submittedUrl.includes(".."));
});

test("maps Gopeed's task-not-found response code to a stable error", async () => {
  const client = new GopeedClient({
    baseUrl: "http://gopeed:9999",
    token: "token",
    fetchImpl: async () => new Response(JSON.stringify({ code: 2001, msg: "task not found", data: null }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    })
  });
  await assert.rejects(() => client.getTask("missing-task"), error =>
    error instanceof GopeedApiError &&
    error.code === "gopeed-task-not-found" &&
    error.apiCode === 2001 &&
    error.status === 502);
});
