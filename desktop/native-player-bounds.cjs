"use strict";

function normalizeNativePlayerBounds(bounds, round = true) {
  if (!bounds || typeof bounds !== "object") throw new Error("The Vivid player surface is not ready.");
  const x = Number(bounds.x), y = Number(bounds.y), width = Number(bounds.width), height = Number(bounds.height);
  if (![x, y, width, height].every(Number.isFinite) || width < 160 || height < 90) {
    throw new Error("The Vivid player surface has invalid dimensions.");
  }
  if (!round) return { x, y, width, height };
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

function resolveNativePlayerScreenBounds(contentBounds, relativeBounds, zoomFactor = 1) {
  if (!contentBounds || ![contentBounds.x, contentBounds.y].every(value => Number.isFinite(Number(value)))) {
    throw new Error("The Vivid app content position is unavailable.");
  }
  const relative = normalizeNativePlayerBounds(relativeBounds, false);
  const zoom = Number(zoomFactor);
  if (!Number.isFinite(zoom) || zoom <= 0 || zoom > 5) throw new Error("The Vivid app zoom factor is invalid.");
  return normalizeNativePlayerBounds({
    x: Number(contentBounds.x) + relative.x * zoom,
    y: Number(contentBounds.y) + relative.y * zoom,
    width: relative.width * zoom,
    height: relative.height * zoom
  });
}

module.exports = { normalizeNativePlayerBounds, resolveNativePlayerScreenBounds };
