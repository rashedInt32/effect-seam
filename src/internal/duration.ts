/** Durations that options take, read one way everywhere. */
import { Duration } from "effect"

/**
 * An Effect duration: `"1 minute"` or `Duration.hours(1)`. Never a bare number,
 * since Effect reads one as milliseconds, and HTTP and most config as seconds.
 */
export type DurationOption = Duration.Duration | `${number} ${Duration.Unit}`

/**
 * Reads a duration option, or gives `undefined` for a bare number or text it
 * cannot read. The types refuse a number, but a plain JavaScript caller, or a
 * string built from an unset environment variable, gets past them.
 */
export const readDuration = (option: unknown): Duration.Duration | undefined => {
  if (typeof option === "number") return undefined
  try {
    return Duration.fromInputUnsafe(option as Duration.Input)
  } catch {
    return undefined
  }
}
