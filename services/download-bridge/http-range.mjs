export function parseByteRange(value, size) {
  if (!Number.isSafeInteger(size) || size <= 0) return false;
  if (!value) return null;
  const match = /^bytes=(\\d*)-(\\d*)$/.exec(String(value).trim());
  if (!match) return false;
  let start, end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return false;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= size) return false;
  return { start, end: Math.min(end, size - 1) };
}
