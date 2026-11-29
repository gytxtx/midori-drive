export function allowInSlidingWindow(hits: number[], now: number, limit: number, windowMs: number): boolean {
  while (hits.length > 0 && now - hits[0] > windowMs) hits.shift();
  if (hits.length >= limit) return false;
  hits.push(now);
  return true;
}
