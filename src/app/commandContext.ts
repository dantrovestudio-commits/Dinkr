import type { CommandContext } from "../domain/commands/result";
import { createId } from "../domain/ids";

/**
 * Real-world context for commands dispatched by the UI. Domain commands stay
 * pure; tests and generators pass their own deterministic context.
 */
export function createCommandContext(now: string = new Date().toISOString()): CommandContext {
  return { now, createId };
}
