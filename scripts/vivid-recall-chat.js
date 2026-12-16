import { tmdbApi } from "./tmdb.js";
import { getImageUrl, getMediaUrl } from "./media.js";
import { escapeHtml, getMediaTitle } from "./utils.js";
import { parseIntent } from "./intent-parser.js";
import { getPlotMatchRecommendations } from "./recommendations.js";
import { matchesRecallTitle } from "./recall-matching.js";

const $ = id => document.getElementById(id);
const history = [];
let busy = false;
let requestVersion = 0;

function cleanText(value, max = 900) {
  return String(value ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
}

function addMessage(role, text, extra = "") {
  const list = $("recall-chat-messages");
  if (!list) return null;
  const item = document.createElement("article");
  item.className = "recall-chat-message " + (role === "assistant" ? "is-assistant" : "is-user");
  item.innerHTML = `
    <div class="recall-chat-avatar" aria-hidden="true">${role === "assistant" ? "V" : "YOU"}</div>
    <div class="recall-chat-bubble">
      <div class="recall-chat-role">${role === "assistant" ? "Vivid Recall" : "You"}</div>
      <p>${escapeHtml(text)}</p>
      ${extra}
    </div>`;
  list.append(item);
  list.scrollTop = list.scrollHeight;
  return item;
}

function setBusy(value) {
  busy = value;
  const send = $("recall-chat-send");
  const input = $("recall-chat-input");
  if (send) {
    send.disabled = value;
    send.innerHTML = value
      ? '<span class="recall-chat-spinner" aria-hidden="true"></span> Thinking'
      : '<span>Find it</span><i class="bi bi-arrow-up-right" aria-hidden="true"></i>';
  }
  if (input) input.disabled = value;
  if (value) setStatus("Vivid AI is thinking through your clues…");
}

function setStatus(text) {
  const status = $("recall-chat-status");
  if (status) status.textContent = text;
}

function errorDiagnostic(error) {
  const customData = error?.customData || null;
  const rawResponse = customData?.serverResponse ||
    customData?.response ||
    customData?.serverResponseText ||
    error?.details ||
    null;
  let responseText = "";
  let parsedResponse = null;
  if (rawResponse) {
    if (typeof rawResponse === "string") {
      try {
        parsedResponse = JSON.parse(rawResponse);
      } catch {
        responseText = rawResponse;
      }
    } else if (typeof rawResponse === "object") {
      parsedResponse = rawResponse;
    }
  }

  const serverError = parsedResponse?.error || parsedResponse || null;
  const inferenceAttempts = Array.isArray(parsedResponse?.diagnostic?.attempts)
    ? parsedResponse.diagnostic.attempts.map(attempt => [
        attempt?.input ? "input=" + attempt.input : "",
        Array.isArray(attempt?.responseKeys) ? "keys=" + attempt.responseKeys.join(",") : "",
        attempt?.finishReason ? "finish=" + attempt.finishReason : "",
        attempt?.usage?.completionTokens != null ? "outputTokens=" + attempt.usage.completionTokens : ""
      ].filter(Boolean).join(" "))
    : [];
  if (serverError) {
    responseText = [
      serverError?.status,
      serverError?.code,
      serverError?.message
    ].filter(Boolean).join(" · ");
  }

  // Cloudflare can return actionable usage and quota details
  // details. Keep these fields visible so a 429 is not misdiagnosed as
  // generic traffic when a model/project free-tier allocation is zero.
  const detailEntries = [
    ...(Array.isArray(serverError?.details) ? serverError.details : []),
    ...(Array.isArray(error?.details) ? error.details : [])
  ];
  const quotaViolations = detailEntries
    .filter(item => /QuotaFailure/i.test(String(item?.["@type"] || item?.type || "")))
    .flatMap(item => Array.isArray(item?.violations) ? item.violations : []);
  const quotaText = quotaViolations.flatMap(item => [
    item?.quotaMetric ? "metric=" + item.quotaMetric : "",
    item?.quotaId ? "quota=" + item.quotaId : "",
    item?.quotaValue != null ? "limit=" + item.quotaValue : "",
    item?.quotaDimensions?.model ? "model=" + item.quotaDimensions.model : "",
    item?.quotaDimensions?.location ? "location=" + item.quotaDimensions.location : ""
  ]).filter(Boolean).join(" | ");

  const retryInfo = detailEntries.find(item => /RetryInfo/i.test(String(item?.["@type"] || item?.type || "")));
  const retryDelay = retryInfo?.retryDelay ? "retry=" + retryInfo.retryDelay : "";
  return cleanText([
    error?.code,
    error?.status ? "HTTP " + error.status : "",
    error?.message,
    responseText && responseText !== error?.message ? "Server: " + responseText : "",
    inferenceAttempts.length ? "Inference: " + inferenceAttempts.join(" | ") : "",
    quotaText,
    retryDelay
  ].filter(Boolean).join(" · ") || "Unknown error", 650);
}

async function verifyCandidates(candidates, version) {
  const verified = [];
  // Keep Recall's catalogue verification bounded: the model may suggest no
  // more than five candidates, and alternate-title lookups only run when a
  // canonical title search did not produce an exact match.
  for (const candidate of (Array.isArray(candidates) ? candidates : []).slice(0, 5)) {
    const title = cleanText(candidate?.title, 120);
    const type = ["movie", "tv"].includes(candidate?.mediaType) ? candidate.mediaType : "all";
    if (!title) continue;
    try {
      const data = type === "movie"
        ? await tmdbApi.searchMovies(title)
        : type === "tv"
          ? await tmdbApi.searchTv(title)
          : await tmdbApi.searchMulti(title);
      if (version !== requestVersion) return [];
      const requested = $("recall-chat-type")?.value || "all";
      const compatible = (data?.results || []).filter(item => {
        const actualType = item.media_type || (item.first_air_date ? "tv" : item.release_date ? "movie" : item.title ? "movie" : "unknown");
        return ["movie", "tv"].includes(actualType) &&
          (type === "all" || actualType === type) &&
          (requested === "all" || actualType === requested);
      }).slice(0, 5);

      // Prefer a canonical exact match. Prefix-only matches are rejected:
      // similarly named films are not interchangeable.
      let result = compatible.find(item => matchesRecallTitle(title, item)) || null;

      // Search may find a catalogue item through an alternate title even when
      // its canonical title differs. Verify that alias against TMDB metadata.
      if (!result) {
        for (const item of compatible.slice(0, 3)) {
          if (version !== requestVersion) return [];
          try {
            const isTv = item.media_type === "tv" || (!item.release_date && item.first_air_date);
            const aliases = isTv
              ? await tmdbApi.tvAlternativeTitles(item.id)
              : await tmdbApi.movieAlternativeTitles(item.id);
            if (version !== requestVersion) return [];
            const aliasRecords = [
              ...(Array.isArray(aliases?.titles) ? aliases.titles : []),
              ...(Array.isArray(aliases?.results) ? aliases.results : [])
            ];
            if (matchesRecallTitle(title, item, aliasRecords)) {
              result = item;
              break;
            }
          } catch {
            // Optional alias metadata must not prevent other candidates.
          }
        }
      }

      if (result) {
        const actualType = result.media_type || (result.first_air_date ? "tv" : "movie");
        if (!verified.some(item => String(item.id) === String(result.id) && item.media_type === actualType)) {
          verified.push({ ...result, media_type: actualType, recallReason: cleanText(candidate.reason, 140) });
        }
      }
    } catch {
      // One failed title lookup should not stop other catalogue checks.
    }
  }
  return verified;
}

function renderVerifiedCards(items) {
  if (!items.length) return "";
  const cards = items.map(item => {
    const title = getMediaTitle(item);
    const year = String(item.release_date || item.first_air_date || "").slice(0, 4);
    const type = item.media_type === "tv" ? "TV series" : "Movie";
    const overview = cleanText(item.overview, 180);
    const reason = cleanText(item.recallReason || (Array.isArray(item.recallEvidence) && item.recallEvidence.length ? "Clues: " + item.recallEvidence.slice(0, 2).join(" · ") : ""), 140);
    return `
      <a class="recall-chat-result" href="${escapeHtml(getMediaUrl(item))}">
        <img src="${escapeHtml(getImageUrl(item.poster_path, "w185"))}" alt="" loading="lazy">
        <span class="recall-chat-result-copy">
          <strong>${escapeHtml(title)}</strong>
          <span>${escapeHtml([type, year].filter(Boolean).join(" · "))}</span>
          ${reason ? `<small>${escapeHtml(reason)}</small>` : overview ? `<small>${escapeHtml(overview)}</small>` : ""}
        </span>
        <i class="bi bi-arrow-up-right" aria-hidden="true"></i>
      </a>`;
  }).join("");
  return `<div class="recall-chat-results"><div class="recall-chat-results-label">CATALOGUE-CHECKED POSSIBLE MATCHES</div>${cards}</div>`;
}

async function fallbackToLocalSearch(version) {
  if (version !== requestVersion) return 0;
  const search = $("intent-query");
  const memory = history.filter(item => item.role === "user").map(item => item.content).join(" ").slice(0, 500);
  if (search && memory) search.value = memory;
  setStatus("Vivid AI unavailable · matching your clues locally…");
  try {
    // Do not retry Vivid AI here: desktop authentication or network failures should fall straight
    // through to deterministic clue matching instead of leaving Recall stalled.
    const intent = parseIntent(memory);
    const matches = await getPlotMatchRecommendations(intent, 5, { localOnly: true });
    if (version !== requestVersion) return 0;
    if (matches.length) {
      addMessage("assistant", "I can still search your memory locally. These titles best match the clues so far:", renderVerifiedCards(matches));
      setStatus("Local Recall found " + matches.length + " possible match" + (matches.length === 1 ? "" : "es") + " · Add another clue to narrow it down.");
    } else {
      addMessage("assistant", "I couldn’t find a strong match from those clues yet. Try adding a character, a scene, the setting, or how the story ended.");
      setStatus("Local Recall is active · More specific clues may help.");
    }
    return matches.length;
  } catch (localError) {
    if (version !== requestVersion) return 0;
    console.warn("Vivid Recall local fallback failed:", localError);
    addMessage("assistant", "Vivid AI is unavailable and the local catalogue search couldn’t complete. Your clues are still here — please try again in a moment.");
    setStatus("Local Recall search failed · " + errorDiagnostic(localError));
    return 0;
  }
}

async function sendMessage(text) {
  const userText = cleanText(text, 700);
  if (!userText || busy) return;
  const input = $("recall-chat-input");
  if (input) input.value = "";
  history.push({ role: "user", content: userText });
  addMessage("user", userText);
  setBusy(true);
  const version = ++requestVersion;

  try {
    const { sendRecallChatMessage } = await import("./cloudflare-ai.js");
    const payload = await sendRecallChatMessage(
      history.slice(-8).map(item => ({ role: item.role, content: item.content })),
      $("recall-chat-type")?.value || "all"
    );
    if (version !== requestVersion) return;
    const reply = cleanText(payload?.reply, 900) || "I’m following your clues. What is one more detail you remember?";
    history.push({ role: "assistant", content: reply });
    const verified = await verifyCandidates(payload?.candidates, version);
    if (version !== requestVersion) return;

    // Use local clue ranking as a second retrieval path when AI title
    // suggestions are sparse. These results already come from the catalogue;
    // the AI suggestions above still require strict title/alias verification.
    let localMatches = [];
    if (verified.length < 3) {
      const memory = history.filter(item => item.role === "user").map(item => item.content).join(" ").slice(0, 500);
      try {
        localMatches = await getPlotMatchRecommendations(parseIntent(memory), 5, { localOnly: true });
      } catch {
        localMatches = [];
      }
      if (version !== requestVersion) return;
    }
    const combined = [...verified];
    for (const item of localMatches) {
      const mediaType = item.media_type || "movie";
      if (combined.some(match => String(match.id) === String(item.id) && match.media_type === mediaType)) continue;
      combined.push({ ...item, media_type: mediaType, recallReason: Array.isArray(item.recallEvidence) && item.recallEvidence.length ? "Clues: " + item.recallEvidence.slice(0, 2).join(" · ") : (item.recommendationReason || "Matched from your story clues") });
    }
    addMessage("assistant", reply, renderVerifiedCards(combined.slice(0, 5)));
    if (verified.length) {
      setStatus("Checked " + verified.length + " AI suggestion" + (verified.length === 1 ? "" : "s") + " against the catalogue" +
        (localMatches.length ? " · Added local clue matches" : "") + " · Add another clue to narrow it down.");
    } else if (combined.length) {
      setStatus("No exact AI title match · Local clue matching found " + combined.length + " possible matches.");
    } else if (Array.isArray(payload?.candidates) && payload.candidates.length) {
      setStatus("No catalogue match yet · Add another clue or correct a guess.");
    } else {
      setStatus("Vivid Recall is active · Add another clue to narrow it down.");
    }
  } catch (error) {
    if (version !== requestVersion) return;
    const errorCode = String(error?.code || "");
    const errorMessage = String(error?.message || error || "Unknown error");
    const fullDiagnostic = errorDiagnostic(error);
    const diagnosticText = errorCode + " " + errorMessage + " " + fullDiagnostic;
    const needsSignIn = /unauthenticated/i.test(diagnosticText) || /\b401\b/.test(diagnosticText);
    const quotaFailure = /\b429\b|resource[_ ]exhausted|quota|rate.?limit/i.test(diagnosticText);
    console.warn("Vivid Recall Vivid AI chat failed (full diagnostic):", {
      code: errorCode || null,
      status: error?.status || error?.customData?.httpStatus || null,
      message: errorMessage,
      customData: error?.customData || null,
      details: error?.details || null,
      diagnostic: fullDiagnostic,
      error
    });
    const userFacingError = needsSignIn
      ? "Vivid AI returned 401 (unauthenticated). Vivid AI requires a signed-in Vivid account. Sign in and try again."
      : quotaFailure
        ? "Vivid AI is temporarily busy or rate-limited. Your clues are still here, and local catalogue search is active."
        : "Vivid AI couldn’t connect this time. Your clues are still saved in this chat, and I’ve switched to local catalogue search.";
    addMessage("assistant", userFacingError);
    const localMatches = await fallbackToLocalSearch(version);
    if (version === requestVersion) {
      const localLabel = needsSignIn ? "Vivid AI 401" : quotaFailure ? "Vivid AI 429" : "Vivid AI connection failed";
      const diagnostic = cleanText(fullDiagnostic, 180);
      setStatus(localLabel + " · " + diagnostic + " · " + (localMatches ? "Local Recall found " + localMatches + " possible matches" : "Local Recall is ready for more clues") + " · Try again shortly.");
    }
  } finally {
    if (version === requestVersion) {
      setBusy(false);
      if (input) input.focus({ preventScroll: true });
    }
  }
}

function init() {
  const form = $("recall-chat-form");
  const input = $("recall-chat-input");
  if (!form || !input) return;
  form.addEventListener("submit", event => {
    event.preventDefault();
    void sendMessage(input.value);
  });
  document.querySelectorAll("[data-recall-prompt]").forEach(button => {
    button.addEventListener("click", () => void sendMessage(button.dataset.recallPrompt || ""));
  });
  $("recall-chat-reset")?.addEventListener("click", () => {
    requestVersion += 1;
    history.length = 0;
    $("recall-chat-messages")?.replaceChildren();
    addMessage("assistant", "Hey, I’m Vivid Recall. Tell me anything you remember — a scene, a character, a strange object, the ending, or just the feeling of the story. We’ll work it out together.");
    setStatus("Vivid Recall AI chat · TMDB title checks");
    setBusy(false);
    input.value = "";
    input.focus();
  });
  addMessage("assistant", "Hey, I’m Vivid Recall. Tell me anything you remember — a scene, a character, a strange object, the ending, or just the feeling of the story. We’ll work it out together.");
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
