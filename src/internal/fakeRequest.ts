/**
 * The headers and cookie jar of a fake request, for `SeamTest` and
 * `Seam.testLayer`.
 */

/** Reads a `cookie` header as Next.js does: values are percent-decoded, and one that cannot be is dropped. */
const parseCookies = (header: string): Map<string, string> => {
  const jar = new Map<string, string>()
  for (const pair of header.split(/; */)) {
    if (pair === "") continue
    const at = pair.indexOf("=")
    try {
      jar.set(at < 0 ? pair : pair.slice(0, at), at < 0 ? "true" : decodeURIComponent(pair.slice(at + 1)))
    } catch {
      continue
    }
  }
  return jar
}

/**
 * In a real request the jar is the `cookie` header, parsed. So a header fills
 * the jar, and `cookies` go into both, over the header's own.
 */
export const fakeRequest = (init: {
  readonly headers?: Record<string, string> | Headers | undefined
  readonly cookies?: Record<string, string> | undefined
}): { readonly headers: Headers; readonly jar: Map<string, string> } => {
  const headers = new Headers(init.headers)
  const jar = parseCookies(headers.get("cookie") ?? "")
  const cookies = Object.entries(init.cookies ?? {})
  for (const [name, value] of cookies) jar.set(name, value)
  if (cookies.length > 0) {
    headers.set("cookie", [...jar].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("; "))
  }
  return { headers, jar }
}
