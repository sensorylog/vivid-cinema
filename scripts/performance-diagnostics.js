/**
 * Opt-in, local-only performance snapshot for the Phase 5 measurement pass.
 * Enable with ?vividPerf=1. Never records URLs, titles, account data or network payloads.
 */
const round = value => Number.isFinite(value) ? Math.round(value * 10) / 10 : null;

function collectSnapshot() {
  const navigation = performance.getEntriesByType("navigation")[0];
  const paints = performance.getEntriesByType("paint");
  const resources = performance.getEntriesByType("resource");
  const paint = name => round(paints.find(entry => entry.name === name)?.startTime);
  const snapshot = {
    page: document.body?.dataset?.vividPage || document.documentElement.dataset.vividPage || "unknown",
    visibility: document.visibilityState,
    navigation: navigation ? {
      domContentLoaded: round(navigation.domContentLoadedEventEnd),
      loadEvent: round(navigation.loadEventEnd),
      domInteractive: round(navigation.domInteractive),
      transferBytes: Number(navigation.transferSize) || 0
    } : null,
    paint: {
      firstPaint: paint("first-paint"),
      firstContentfulPaint: paint("first-contentful-paint")
    },
    resources: {
      count: resources.length,
      transferBytes: resources.reduce((sum, entry) => sum + (Number(entry.transferSize) || 0), 0),
      durationMs: round(resources.reduce((sum, entry) => sum + (Number(entry.duration) || 0), 0))
    },
    longTasks: { count: 0, durationMs: 0 },
    largestContentfulPaint: null,
    memory: performance.memory ? {
      usedBytes: Number(performance.memory.usedJSHeapSize) || 0,
      limitBytes: Number(performance.memory.jsHeapSizeLimit) || 0
    } : null
  };

  const observers = [];
  const observe = (type, callback) => {
    if (typeof PerformanceObserver === "undefined" || !PerformanceObserver.supportedEntryTypes?.includes(type)) return;
    try {
      const observer = new PerformanceObserver(list => callback(list.getEntries()));
      observer.observe({ type, buffered: true });
      observers.push(observer);
    } catch {}
  };
  observe("longtask", entries => {
    for (const entry of entries) {
      snapshot.longTasks.count++;
      snapshot.longTasks.durationMs = round(snapshot.longTasks.durationMs + entry.duration);
    }
  });
  observe("largest-contentful-paint", entries => {
    for (const entry of entries) snapshot.largestContentfulPaint = round(entry.startTime);
  });

  let reported = false;
  const report = () => {
    if (reported) return;
    reported = true;
    for (const observer of observers) observer.disconnect();
    console.info("[Vivid performance snapshot]", snapshot);
  };
  window.addEventListener("pagehide", report, { once: true });
  window.setTimeout(report, 15000, { once: true });
  return snapshot;
}

if (typeof window !== "undefined" && new URLSearchParams(location.search).get("vividPerf") === "1") {
  collectSnapshot();
}
