/**
 * The mark on what `Form.invalid` fails with. Next.js loads a module twice, and
 * the symbol registry is the same for both, so either copy knows the other's.
 * A tag alone would also match an error of the app's own. Client-safe.
 */
export const INVALID: unique symbol = Symbol.for("effect-seam/invalid")
