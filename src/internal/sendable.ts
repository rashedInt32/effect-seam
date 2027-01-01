/**
 * Dev-only checks on what an action sends to the browser. React's own error
 * names no fix, so seam names the value and the `output` option. A declared
 * error that can hold anything may carry a raw error message there.
 */
import { DateTime, Option, type Schema, SchemaAST } from "effect"
import { help } from "./help.ts"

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
  help(
    `seam: the action returned ${found}. React can send only plain data, Date, Map and Set to the browser. ` +
      "Return plain data, or declare an `output` schema to encode the value.",
    "unsendable-value",
  )

/** True when the schema accepts any value at some depth: `Unknown`, `Any`, and `Defect`, whose type side is `Unknown`. */
const holdsAnything = (ast: SchemaAST.AST, depth = 0): boolean => {
  if (depth > MAX_DEPTH) return false
  if (SchemaAST.isUnknown(ast) || SchemaAST.isAny(ast)) return true
  if (SchemaAST.isUnion(ast)) return ast.types.some((member) => holdsAnything(member, depth + 1))
  if (SchemaAST.isArrays(ast)) return [...ast.elements, ...ast.rest].some((item) => holdsAnything(item, depth + 1))
  if (SchemaAST.isObjects(ast)) {
    return ast.propertySignatures.some((property) => holdsAnything(property.type, depth + 1)) ||
      ast.indexSignatures.some((index) => holdsAnything(index.type, depth + 1))
  }
  return false
}

/**
 * The warning for a declared error with a field that can hold anything, or
 * `undefined`. Every declared field is encoded to the browser, so a
 * `cause: Schema.Defect()` sends the raw error message, such as a database
 * host and user.
 */
export const openFieldWarning = (fields: Schema.Struct.Fields): string | undefined => {
  const open = Object.entries(fields).find(([, field]) => holdsAnything(field.ast))
  if (open === undefined) return undefined
  const tag = fields._tag?.ast
  const name = tag !== undefined && SchemaAST.isLiteral(tag) ? String(tag.literal) : "error"
  return help(
    `seam: the declared error ${name} has a field \`${open[0]}\` that can hold any value. ` +
      "Every declared field reaches the browser, so a raw error message or stack would too. " +
      "Map it to a safe field before you fail, or hide the error with Effect.orDie.",
    "open-error-field",
  )
}
