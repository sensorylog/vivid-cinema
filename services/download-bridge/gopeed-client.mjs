const MAGNET_HASH = /(?:^|[&?])xt=urn:btih:([a-f0-9]{40}|[a-z2-7]{32})(?:&|$)/i;
const TRUSTED_TRACKERS = [
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "https://tracker.gbitt.info/announce",
  "https://tracker.tamersunion.org:443/announce",
  "https://1337.abcvg.info:443/announce",
  "wss://tracker.openwebtorrent.com",
  "wss://tracker.webtorrent.dev"
];

export class GopeedApiError extends Error {
  constructor(message, { status = 502, code = "gopeed-api-error", apiCode = null } = {}) {
    super(message);
    this.name = "GopeedApiError";
    this.status = status;
    this.code = code;
    this.apiCode = apiCode;
  }
}

function validateMagnet(value) {
  const magnet = String(value || "").trim();
  const match = /^magnet:\?/i.test(magnet) && MAGNET_HASH.exec(magnet.slice(magnet.indexOf("?")));
  if (!match) {
    throw new GopeedApiError("A valid BitTorrent magnet link is required.", { status: 400, code: "invalid-magnet" });
  }
  let parsed;
  try { parsed = new URL(magnet); }
  catch { throw new GopeedApiError("A valid BitTorrent magnet link is required.", { status: 400, code: "invalid-magnet" }); }
  const safe = new URLSearchParams();
  safe.set("xt", "urn:btih:" + match[1].toLowerCase());
  const displayName = String(parsed.searchParams.get("dn") || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ").trim().replace(/^\.+/, "").trim().slice(0, 160);
  if (displayName) safe.set("dn", displayName);
  const supplied = [...new Set(parsed.searchParams.getAll("tr").filter(tracker => TRUSTED_TRACKERS.includes(tracker)))];
  for (const tracker of supplied) safe.append("tr", tracker);
  return "magnet:?" + safe.toString();
}

function exactSelectedIndex(value, fileCount) {
  if (!Number.isSafeInteger(value) || value < 0 || value >= fileCount) {
    throw new GopeedApiError("The selected file index is not present in the resolved torrent.", {
      status: 400,
      code: "invalid-file-selection"
    });
  }
  return value;
}

export class GopeedClient {
  constructor({ baseUrl, token, fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {}) {
    let base;
    try { base = new URL(String(baseUrl || "")); }
    catch { throw new Error("GOPEED_API_URL must be a valid URL."); }
    if (!["http:", "https:"].includes(base.protocol) || base.username || base.password) {
      throw new Error("GOPEED_API_URL must use HTTP(S) without embedded credentials.");
    }
    if (!String(token || "").trim()) throw new Error("GOPEED_API_TOKEN is required.");
    if (typeof fetchImpl !== "function") throw new Error("A fetch implementation is required.");
    this.baseUrl = base;
    this.token = String(token);
    this.fetchImpl = fetchImpl;
    this.timeoutMs = Math.max(1000, Math.min(60000, Number(timeoutMs) || 15000));
  }

  async request(path, { method = "GET", body } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(new URL(path, this.baseUrl), {
        method,
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          "X-Api-Token": this.token,
          ...(body === undefined ? {} : { "Content-Type": "application/json" })
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
      let payload;
      try {
        const raw = await response.text();
        if (raw.length > 4 * 1024 * 1024) throw new Error("response too large");
        payload = JSON.parse(raw);
      } catch {
        throw new GopeedApiError("Gopeed returned an invalid or oversized API response.");
      }
      if (!response.ok || !payload || Number(payload.code) !== 0) {
        throw new GopeedApiError(
          String(payload?.msg || "Gopeed rejected the request.").slice(0, 240),
          {
            status: response.status >= 400 && response.status < 600 ? response.status : 502,
            code: Number(payload?.code) === 2001 ? "gopeed-task-not-found" : "gopeed-api-error",
            apiCode: Number(payload?.code) || null
          }
        );
      }
      return payload.data;
    } catch (error) {
      if (error instanceof GopeedApiError) throw error;
      if (error?.name === "AbortError") {
        throw new GopeedApiError("Gopeed did not respond before the request timed out.", { status: 504, code: "gopeed-timeout" });
      }
      throw new GopeedApiError("Gopeed is temporarily unavailable.", { status: 503, code: "gopeed-unavailable" });
    } finally {
      clearTimeout(timer);
    }
  }

  async resolveMagnet(value) {
    const magnet = validateMagnet(value);
    const result = await this.request("/api/v1/resolve", {
      method: "POST",
      body: { req: { url: magnet } }
    });
    const files = result?.res?.files;
    if (!result?.id || !Array.isArray(files) || files.length === 0 || files.length > 5000) {
      throw new GopeedApiError("Gopeed did not return usable torrent file metadata.");
    }
    return {
      id: String(result.id),
      name: String(result.res.name || ""),
      hash: String(result.res.hash || ""),
      size: Number(result.res.size) || 0,
      files: files.map((file, index) => ({
        index,
        name: String(file?.name || ""),
        path: String(file?.path || ""),
        size: Number(file?.size) || 0
      }))
    };
  }

  async createSingleFileTask(resolved, selectedFileIndex, { outputDir } = {}) {
    if (!resolved || typeof resolved.id !== "string" || !Array.isArray(resolved.files)) {
      throw new GopeedApiError("A fresh Gopeed resolution is required.", { status: 400, code: "invalid-resolution" });
    }
    const index = exactSelectedIndex(selectedFileIndex, resolved.files.length);
    const selected = resolved.files[index];
    if (!selected?.name || !Number.isSafeInteger(selected.size) || selected.size <= 0) {
      throw new GopeedApiError("The selected torrent file has invalid metadata.", { status: 400, code: "invalid-file-metadata" });
    }

    if (typeof outputDir !== "string" || !outputDir.startsWith("/") || outputDir.includes("\0") ||
        outputDir.split("/").some(part => part === "..")) {
      throw new GopeedApiError("A private absolute output directory is required.", { status: 400, code: "invalid-output-directory" });
    }
    const taskId = await this.request("/api/v1/tasks", {
      method: "POST",
      body: { rid: resolved.id, opts: { selectFiles: [index], path: outputDir, skipAutoCategorize: true } }
    });
    if (typeof taskId !== "string" || !taskId.trim()) {
      throw new GopeedApiError("Gopeed did not return a valid task identifier.");
    }

    try {
      const task = await this.getTask(taskId);
      const actual = task?.meta?.opts?.selectFiles;
      if (!Array.isArray(actual) || actual.length !== 1 || actual[0] !== index ||
          task?.meta?.opts?.path !== outputDir ||
          task?.meta?.opts?.skipAutoCategorize !== true) {
        throw new GopeedApiError("Gopeed did not confirm the exact single-file selection.", {
          status: 502,
          code: "file-selection-not-confirmed"
        });
      }
      const files = task?.meta?.res?.files;
      if (!Array.isArray(files) || !files[index] ||
          String(files[index].name || "") !== selected.name ||
          String(files[index].path || "") !== selected.path ||
          Number(files[index].size) !== selected.size) {
        throw new GopeedApiError("Gopeed task metadata does not match the resolved selected file.", {
          status: 502,
          code: "task-metadata-mismatch"
        });
      }
      return {
        id: taskId,
        selectedFileIndex: index,
        selectedFile: selected,
        task
      };
    } catch (error) {
      await this.deleteTask(taskId).catch(() => {});
      throw error;
    }
  }

  async getTask(taskId) {
    const id = String(taskId || "");
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(id)) {
      throw new GopeedApiError("Invalid Gopeed task identifier.", { status: 400, code: "invalid-task-id" });
    }
    return this.request("/api/v1/tasks/" + encodeURIComponent(id));
  }

  async listTasks() {
    const result = await this.request("/api/v1/tasks");
    if (!Array.isArray(result)) throw new GopeedApiError("Gopeed returned an invalid task list.");
    return result;
  }

  async deleteTask(taskId) {
    const id = String(taskId || "");
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(id)) {
      throw new GopeedApiError("Invalid Gopeed task identifier.", { status: 400, code: "invalid-task-id" });
    }
    return this.request("/api/v1/tasks/" + encodeURIComponent(id), { method: "DELETE" });
  }
}
