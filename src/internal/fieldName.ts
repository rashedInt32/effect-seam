/**
 * A form field's name, the path it stands for, and the key `fieldErrors` gives
 * that path. Client-safe.
 */

const isIndex = (part: string): boolean => /^(0|[1-9]\d*)$/.test(part) && Number(part) < 2 ** 32 - 1

const partOf = (part: string): string | number => isIndex(part) ? Number(part) : part

/**
 * The path a posted name stands for, read as Effect's `Schema.fromFormData`
 * reads it: `address[zip]` and `address.zip` are both `["address", "zip"]`.
 * `tags[]` ends in an empty part, since its place in the list is not in the name.
 */
export const pathOfName = (name: string): ReadonlyArray<string | number> => {
  const dotted = name.replace(/\[([^\]\r\n\u2028\u2029]*)(\])?/g, (match, content: string, closing) => closing ? `.${content}` : match)
  return (dotted.startsWith(".") ? dotted.slice(1) : dotted).split(".").map(partOf)
}

/** The one spelling seam uses for a path, as the keys of `fieldErrors`: `address[zip]`, `tags[0]`, `""` for the whole form. */
export const keyOfPath = (path: ReadonlyArray<string | number>): string =>
  path.map((part, i) => (i === 0 ? String(part) : `[${String(part)}]`)).join("")

/** The path of such a key. Only brackets nest in one, so a JSON field named `user.name` is a single part. */
export const pathOfKey = (key: string): ReadonlyArray<string | number> => {
  if (key === "") return []
  const nested = key.indexOf("[")
  if (nested === -1 || !key.endsWith("]")) return [key]
  return [key.slice(0, nested), ...key.slice(nested + 1, -1).split("][").map(partOf)]
}

/**
 * How deep a form field name may nest, counting each `[` and `.`. A form
 * field such as `a[b][c]` becomes nested data, and one hostile name 1 MiB
 * long would build a tree 300,000 levels deep on every decode.
 */
export const MAX_NAME_DEPTH = 32

/** What comes before the level that is one too many, for a name that nests too deep. */
export const beforeTooDeep = (name: string): string | undefined => {
  let depth = 0
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i)
    if ((c === 91 || c === 46) && ++depth > MAX_NAME_DEPTH) return name.slice(0, i)
  }
  return undefined
}
