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
  const interactionDurations = new Map();
  let clsSessionValue = 0;
  let clsSessionStart = 0;
  let clsLastShiftTime = 0;
  let cumulativeLayoutShift = 0;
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
    cumulativeLayoutShift: 0,
    interactionToNextPaint: null,
    interactionCount: 0,
    memory: performance.memory ? {
      usedBytes: Number(performance.memory.usedJSHeapSize) || 0,
      limitBytes: Number(performance.memory.jsHeapSizeLimit) || 0
    } : null
  };

  const observers = [];
  const observe = (type, callback, options = {}) => {
    if (typeof PerformanceObserver === "undefined" || !PerformanceObserver.supportedEntryTypes?.includes(type)) return;
    try {
      const observer = new PerformanceObserver(list => callback(list.getEntries()));
      observer.observe({ type, buffered: true, ...options });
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
  observe("layout-shift", entries => {
    for (const entry of entries) {
      if (entry.hadRecentInput) continue;
      if (entry.startTime - clsLastShiftTime < 1000 && entry.startTime - clsSessionStart < 5000) {
        clsSessionValue += entry.value;
      } else {
        clsSessionValue = entry.value;
        clsSessionStart = entry.startTime;
      }
      clsLastShiftTime = entry.startTime;
      cumulativeLayoutShift = Math.max(cumulativeLayoutShift, clsSessionValue);
    }
    snapshot.cumulativeLayoutShift = round(cumulativeLayoutShift);
  });
  observe("event", entries => {
    for (const entry of entries) {
      const interactionId = Number(entry.interactionId || 0);
      if (interactionId <= 0 || !Number.isFinite(Number(entry.duration))) continue;
      interactionDurations.set(interactionId, Math.max(interactionDurations.get(interactionId) || 0, Number(entry.duration)));
    }
  }, { durationThreshold: 16 });

  let reported = false;
  const report = () => {
    if (reported) return;
    reported = true;
    for (const observer of observers) observer.disconnect();
    const interactions = [...interactionDurations.values()].sort((a, b) => a - b);
    snapshot.interactionCount = interactions.length;
    if (interactions.length) {
      const p98Index = Math.max(0, Math.ceil(interactions.length * 0.98) - 1);
      snapshot.interactionToNextPaint = round(interactions[p98Index]);
    }
    console.info("[Vivid performance snapshot]", snapshot);
  };
  window.addEventListener("pagehide", report, { once: true });
  window.setTimeout(report, 15000, { once: true });
  return snapshot;
}

if (typeof window !== "undefined" && new URLSearchParams(location.search).get("vividPerf") === "1") {
  collectSnapshot();
}
