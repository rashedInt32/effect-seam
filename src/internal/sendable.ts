/**
 * Dev-only check that an action's result can cross to the browser. React's
 * own error names no fix, so seam names the value and the `output` option.
 */
import { DateTime, Option } from "effect"

const MAX_DEPTH = 8
const MAX_NODES = 2000

const isAllowedBuiltIn = (value: object): boolean =>
  value instanceof Date || value instanceof Map || value instanceof Set || value instanceof Error ||
  value instanceof ArrayBuffer || ArrayBuffer.isView(value) || value instanceof Promise ||
  (typeof Blob !== "undefined" && value instanceof Blob) ||
  (typeof FormData !== "undefined" && value instanceof FormData) ||
  (typeof ReadableStream !== "undefined" && value instanceof ReadableStream) ||
  Symbol.asyncIterator in value

const nameOf = (value: object): string => {
  if (Option.isOption(value)) return "Option"
  if (DateTime.isDateTime(value)) return "DateTime"
  const name = (Object.getPrototypeOf(value) as { constructor?: { name?: string } } | null)?.constructor?.name
  return name !== undefined && name !== "" && name !== "Object" ? name : "object with a class prototype"
}

const article = (name: string) => (/^[AEIOU]/i.test(name) ? `an ${name}` : `a ${name}`)

/** Describes the first value React cannot send, or `undefined` when all of it can go. */
export const findUnsendable = (root: unknown): string | undefined => {
  let nodes = 0
  const visit = (value: unknown, path: string, depth: number): string | undefined => {
    if (value === null || typeof value !== "object" || depth > MAX_DEPTH || ++nodes > MAX_NODES) return undefined
    const where = path === "" ? "the top level" : path
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const found = visit(value[i], `${path}[${i}]`, depth + 1)
        if (found !== undefined) return found
      }
      return undefined
    }
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) {
      if (value instanceof Map) {
        for (const [k, v] of value) {
          const found = visit(k, `${path}<key>`, depth + 1) ?? visit(v, `${path}<${String(k)}>`, depth + 1)
          if (found !== undefined) return found
        }
        return undefined
      }
      if (value instanceof Set) {
        for (const v of value) {
          const found = visit(v, `${path}<item>`, depth + 1)
          if (found !== undefined) return found
        }
        return undefined
      }
      return isAllowedBuiltIn(value) ? undefined : `${article(nameOf(value))} at ${where}`
    }
    for (const key of Object.keys(value)) {
      const found = visit((value as Record<string, unknown>)[key], path === "" ? key : `${path}.${key}`, depth + 1)
      if (found !== undefined) return found
    }
    return undefined
  }
  return visit(root, "", 0)
}

export const unsendableMessage = (found: string): string =>
  `seam: the action returned ${found}. React can send only plain data, Date, Map and Set to the browser. ` +
  "Return plain data, or declare an `output` schema to encode the value."
