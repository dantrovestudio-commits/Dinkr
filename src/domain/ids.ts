import type { ID } from "./types";

let fallbackCounter = 0;

/**
 * Stable opaque ID. Uses crypto.randomUUID when available. The fallback mixes
 * time, an incrementing counter and random bytes so two calls in the same
 * millisecond cannot collide.
 */
export function createId(): ID {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") {
    return c.randomUUID();
  }
  fallbackCounter = (fallbackCounter + 1) % 0xffff;
  const randomPart =
    c && typeof c.getRandomValues === "function"
      ? Array.from(c.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("")
      : Math.random().toString(16).slice(2).padEnd(16, "0").slice(0, 16);
  return `id-${Date.now().toString(36)}-${fallbackCounter.toString(36)}-${randomPart}`;
}
