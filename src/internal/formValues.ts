/**
 * The text a failed form gets back when it was posted without JavaScript, so
 * the page can come back filled in. See SPEC D48.
 *
 * It goes into the page's HTML, so a field is left out unless the schema says
 * it is there and nothing says it is private. Whatever can't be told is left out.
 */
import { SchemaAST } from "effect"
import type * as ActionResult from "../ActionResult.ts"
import { beforeTooDeep, keyOfPath, pathOfName } from "./fieldName.ts"

const isRedacted = (ast: SchemaAST.AST): boolean =>
  (ast.annotations?.representation as { readonly id?: unknown } | undefined)?.id === "effect/schema/Redacted"

/** The schemas right inside one: a list's items, a struct's fields, a union's members, and what each is encoded from. */
const inside = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const encodings = ast.encoding?.map((link) => link.to) ?? []
  switch (ast._tag) {
    case "Declaration":
      return [...ast.typeParameters, ...encodings]
    case "Objects":
      return [...ast.propertySignatures.map((field) => field.type), ...ast.indexSignatures.map((index) => index.type), ...encodings]
    case "Arrays":
      return [...ast.elements, ...ast.rest, ...encodings]
    case "Union":
      return [...ast.types, ...encodings]
    case "Suspend":
      return [ast.thunk(), ...encodings]
    default:
      return encodings
  }
}

/** Whether a schema is redacted, or holds something that is, at any depth. */
const holdsRedacted = (ast: SchemaAST.AST, seen = new Set<SchemaAST.AST>()): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  return isRedacted(ast) || inside(ast).some((inner) => holdsRedacted(inner, seen))
}

/**
 * The structs whose fields the form names, or `undefined` when nothing may go
 * back. A schema can be read through layers, each a transformation of the one
 * below, and only the lowest has the form's names. So when a layer above it
 * hides something, no name can be trusted. A class is the exception: it is its
 * own struct, with the same fields.
 */
const structsOf = (ast: SchemaAST.AST, seen = new Set<SchemaAST.AST>()): ReadonlyArray<SchemaAST.Objects> | undefined => {
  if (seen.has(ast)) return []
  seen.add(ast)
  const posted = ast.encoding?.at(-1)?.to
  if (posted !== undefined) {
    const isClass = ast._tag === "Declaration" && ast.encoding?.length === 1 && !isRedacted(ast) && ast.typeParameters.every((own) => own === posted)
    return !isClass && holdsRedacted(ast) ? undefined : structsOf(posted, seen)
  }
  if (isRedacted(ast)) return undefined
  if (ast._tag === "Objects") return [ast]
  if (ast._tag === "Suspend") return structsOf(ast.thunk(), seen)
  if (ast._tag !== "Union") return []
  const members = ast.types.map((member) => structsOf(member, seen))
  return members.every((member) => member !== undefined) ? members.flat() : undefined
}

interface Names {
  /** Whether the input has a field of this name at all. */
  readonly has: (name: string) => boolean
  /** Whether its text may go back. */
  readonly gives: (name: string) => boolean
}

const namesIn = (ast: SchemaAST.AST): Names => {
  const posted = structsOf(SchemaAST.toEncoded(ast)) ?? []
  const names = new Set(posted.flatMap((struct) => struct.propertySignatures.map((field) => field.name)))
  const has = (name: string) => names.has(name) || posted.some((struct) => struct.indexSignatures.length > 0)
  const structs = structsOf(ast)
  if (structs === undefined || structs.some((struct) => struct.indexSignatures.some((index) => holdsRedacted(index.type)))) {
    return { has, gives: () => false }
  }
  const hidden = new Set(structs.flatMap((struct) => struct.propertySignatures.filter((field) => holdsRedacted(field.type)).map((field) => field.name)))
  return { has, gives: (name) => has(name) && !hidden.has(name) }
}

const SECRET_PART = /password|passwd|passphrase|passcode|pwd|secret|token|cardnumber|creditcard|securitycode|apikey|privatekey/
const SECRET_WORDS: ReadonlySet<string> = new Set(["pin", "otp", "cvc", "cvv", "ssn"])

/** `pinCode`, `SIMPin` and `new_pin2` all hold the word `pin`, and `shipping` does not. */
const wordsOf = (name: string): ReadonlyArray<string> =>
  name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").split(/[^A-Za-z]+/).map((word) => word.toLowerCase())

/** Whether a field is named like a secret, for one whose author forgot to redact it. */
const soundsSecret = (part: string | number): boolean => {
  const name = String(part)
  return SECRET_PART.test(name.toLowerCase().replace(/[^a-z0-9]/g, "")) || wordsOf(name).some((word) => SECRET_WORDS.has(word))
}

/**
 * The most that goes back, counted in UTF-8. React posts the last state again
 * with the next submit, so this text counts twice there, and Next.js stops a
 * body at 1 MB.
 */
const MAX_BYTES = 256 * 1024


/** The most that JSON puts around a name or a text: quotes, a colon, a comma, `null`. */
const PUNCTUATION = 8

const encoder = new TextEncoder()
const bytes = (text: string): number => encoder.encode(text).length

export interface Kept {
  readonly values: ActionResult.FormValues
  /** The fields that did not fit. */
  readonly tooBig: ReadonlyArray<string>
}

/** Builds, for one input schema, what picks the text that may go back. The schema is read once, at the first failure. */
export const formValues = (ast: SchemaAST.AST) => {
  let names: Names | undefined
  return (form: FormData): Kept => {
    names ??= namesIn(ast)
    /** Each field's text, or `null` for one that was sent and stays here. */
    const found = new Map<string, Array<string> | null>()
    for (const [sent, value] of form) {
      // A name nested past the limit was refused before it was read, and takes long to read.
      if (typeof value !== "string" || sent.startsWith("$ACTION_") || beforeTooDeep(sent) !== undefined) continue
      const path = pathOfName(sent)
      const placed = path.length > 1 && path.at(-1) === "" ? path.slice(0, -1) : path
      const top = String(placed[0])
      // An object can't carry `__proto__` as a plain key. An empty part has no place to go back to.
      if (top === "__proto__" || placed.includes("") || !names.has(top)) continue
      const key = keyOfPath(placed)
      const all = found.get(key)
      if (!names.gives(top) || placed.some(soundsSecret)) found.set(key, null)
      else if (all === undefined) found.set(key, [value])
      else all?.push(value)
    }
    const values: Record<string, string | ReadonlyArray<string> | null> = {}
    const tooBig: Array<string> = []
    let left = MAX_BYTES
    for (const [key, all] of found) {
      const named = bytes(key) + PUNCTUATION
      const size = all === null ? named : all.reduce((sum, value) => sum + bytes(value) + PUNCTUATION, named)
      const fits = size <= left
      if (!fits && all !== null) tooBig.push(key)
      // Names count too. When not even that fits, the field is not mentioned at all.
      if (!fits && named > left) continue
      left -= fits ? size : named
      values[key] = !fits || all === null ? null : all.length > 1 ? all : all[0]!
    }
    return { values, tooBig }
  }
}
