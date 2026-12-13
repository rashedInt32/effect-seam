/**
 * Reading a route's request body and query for `App.route`'s `body` and
 * `searchParams` options. Untrusted input: the body is read with a size cap,
 * and only JSON and form bodies are parsed.
 *
 * A browser sends a form, or a body with no content type, to any site without
 * a CORS preflight. So a body with no content type is refused, and a form from
 * another origin is refused before it is read, as Next.js does for actions.
 */

/** The default `maxBodySize`: 1 MiB, the same as Next's server action limit. */
export const DEFAULT_MAX_BODY_SIZE = 1024 * 1024

export type BodyRead =
  | { readonly _tag: "Parsed"; readonly value: unknown }
  | { readonly _tag: "TooLarge" }
  | { readonly _tag: "Unsupported" }
  | { readonly _tag: "CrossSite" }
  | { readonly _tag: "Malformed"; readonly message: string }

/**
 * Reads at most `max` bytes. A declared length over the cap is refused before
 * any read. A body with no declared length is read until it passes the cap,
 * then cancelled. Returns `undefined` when the body is too large, and
 * `"failed"` when the stream errors, as a dropped upload does.
 */
const readCapped = async (request: Request, max: number): Promise<Uint8Array<ArrayBuffer> | undefined | "failed"> => {
  const declared = request.headers.get("content-length")
  if (declared !== null && Number(declared) > max) return undefined
  if (request.body === null) return new Uint8Array(0)
  const reader = request.body.getReader()
  const chunks: Array<Uint8Array> = []
  let size = 0
  for (;;) {
    let read: ReadableStreamReadResult<Uint8Array>
    try {
      read = await reader.read()
    } catch {
      return "failed"
    }
    const { done, value } = read
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => undefined)
      return undefined
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.byteLength
  }
  return bytes
}

const mediaType = (request: Request): string =>
  (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase()

const isJson = (type: string): boolean => type === "application/json" || type.endsWith("+json")

const isForm = (type: string): boolean => type === "multipart/form-data" || type === "application/x-www-form-urlencoded"

/** The first value of a header that proxies may send as a list. */
const firstOf = (value: string | null): string | undefined => value?.split(",")[0]?.trim() || undefined

const hostOf = (origin: string): string | undefined => {
  try {
    return new URL(origin).host
  } catch {
    return undefined
  }
}

/**
 * True when the request has no Origin, or one whose host is this server's:
 * the forwarded host, the Host header, or the URL's host. A request with no
 * Origin did not come from a browser page, which always sends one with a POST.
 * The opaque origin `"null"` counts as another site.
 */
const isSameOrigin = (request: Request): boolean => {
  const origin = request.headers.get("origin")
  if (origin === null) return true
  const host = hostOf(origin)
  if (host === undefined) return false
  return host === firstOf(request.headers.get("x-forwarded-host")) || host === request.headers.get("host") ||
    host === new URL(request.url).host
}

/**
 * Reads and parses the body. An empty body parses to `undefined`, so the
 * schema decides whether it may be absent. JSON parses with `JSON.parse`, and
 * forms parse to a `FormData`.
 */
export const readBody = async (request: Request, max: number): Promise<BodyRead> => {
  const type = mediaType(request)
  if (type !== "" && !isJson(type) && !isForm(type)) return { _tag: "Unsupported" }
  if (isForm(type) && !isSameOrigin(request)) return { _tag: "CrossSite" }
  const bytes = await readCapped(request, max)
  if (bytes === undefined) return { _tag: "TooLarge" }
  // The client's doing, not a server fault, so it is a 400 and is not reported.
  if (bytes === "failed") return { _tag: "Malformed", message: "The request body ended early" }
  if (bytes.byteLength === 0) return { _tag: "Parsed", value: undefined }
  if (type === "") return { _tag: "Unsupported" }
  if (isForm(type)) {
    try {
      const contentType = request.headers.get("content-type")!
      return { _tag: "Parsed", value: await new Response(bytes, { headers: { "content-type": contentType } }).formData() }
    } catch {
      return { _tag: "Malformed", message: "Expected a form body" }
    }
  }
  try {
    return { _tag: "Parsed", value: JSON.parse(new TextDecoder().decode(bytes)) }
  } catch {
    return { _tag: "Malformed", message: "Expected a JSON body" }
  }
}

/**
 * The query as a record: a key given once maps to its string, a repeated key
 * to all its values. One pass over the pairs, since `getAll` per key scans
 * them all each time. `Object.fromEntries` defines keys, so `__proto__` stays
 * a plain key.
 */
export const searchRecord = (url: string): Record<string, string | Array<string>> => {
  const values = new Map<string, Array<string>>()
  for (const [key, value] of new URL(url).searchParams) {
    const all = values.get(key)
    if (all === undefined) values.set(key, [value])
    else all.push(value)
  }
  return Object.fromEntries([...values].map(([key, all]) => [key, all.length === 1 ? all[0]! : all]))
}
