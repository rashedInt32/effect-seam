/**
 * The page that explains seam's own messages. Each says what happened, why, and
 * how to fix it, then links its section here. See SPEC D44.
 */
const PAGE = "https://effect-seam.pages.dev/reference/messages"

/** The sections of `docs/reference/messages.md`. A test checks that each exists, and that each is used. */
export const TOPICS = [
  "missing-service",
  "layer-failed",
  "disposed",
  "replaced",
  "dispose-timeout",
  "params-404",
  "messages-option",
  "slow-reporter",
  "bound-argument",
  "dropped-failure",
  "values-too-big",
  "invalid-without-message",
  "error-not-encoded",
  "open-error-field",
  "unsendable-value",
  "not-a-response",
  "used-response",
  "no-status",
  "max-body-size",
  "body-cap-without-body",
  "cache-control",
  "keep-alive",
  "after-request",
  "after-response",
] as const

export const help = (message: string, topic: typeof TOPICS[number]): string => `${message}\nMore: ${PAGE}#${topic}`
