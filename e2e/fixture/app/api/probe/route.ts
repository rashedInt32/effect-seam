import { Seam } from "effect-seam"
import { Effect } from "effect"
import { App } from "@/lib/app"
import { log } from "@/lib/log"
import { Probe } from "@/lib/services"

export const dynamic = "force-dynamic"

export const GET = App.route(Effect.fn("probeRoute")(function*(request) {
  const url = new URL(request.url)
  const hold = Number(url.searchParams.get("hold") ?? 0)
  const probe = yield* Probe
  yield* Effect.yieldNow
  if (hold > 0) yield* Effect.sleep(hold)
  const echo = yield* Seam.header("x-echo")
  const src = url.searchParams.get("src") ?? "route"
  log({ ev: "hit", src, rt: probe.rt, version: probe.version })
  yield* Seam.after(Effect.sync(() => log({ ev: "after", src, rt: probe.rt })))
  return Response.json({ rt: probe.rt, version: probe.version, echo })
}))

export const POST = App.route(Effect.fn("probeCookie")(function*() {
  yield* Seam.setCookie("route-cookie", "yes", { httpOnly: true })
  return new Response("ok")
}))
