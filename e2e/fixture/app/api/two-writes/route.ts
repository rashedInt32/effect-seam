import { Seam } from "effect-seam"
import { Effect } from "effect"
import { App } from "@/lib/app"
import { log } from "@/lib/log"

// [37] Two writes with a wait between them. The harness hangs up during the wait. With `?cookie`,
// a cookie comes between them too, which Next.js refuses once the client left and `after` work waits.
const twoWrites = App.route((request) =>
  Effect.gen(function*() {
    const cookie = new URL(request.url).searchParams.has("cookie")
    const method = cookie ? `${request.method} cookie` : request.method
    log({ ev: "write", method, n: 1 })
    if (cookie) yield* Seam.after(Effect.void)
    yield* Effect.sleep("400 millis")
    if (cookie) yield* Seam.setCookie("voted", "1")
    log({ ev: "write", method, n: 2 })
    return new Response("saved")
  }))

// [37] Reads the body itself. The harness breaks the upload off halfway.
export const PUT = App.route((request) =>
  Effect.gen(function*() {
    log({ ev: "upload", state: "reading" })
    const body = yield* Effect.promise(() => request.json()).pipe(Effect.onError(() => Effect.sync(() => log({ ev: "upload", state: "broken" }))))
    return Response.json(body)
  }))

export { twoWrites as GET, twoWrites as POST }
