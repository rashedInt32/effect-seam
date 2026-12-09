"use server"

import { Nav, Seam } from "effect-seam"
import { Effect, Schema } from "effect"
import { App } from "@/lib/app"
import { log } from "@/lib/log"
import { Probe, QueueFull, Secret } from "@/lib/services"

export const ping = App.action(Effect.fn("ping")(function*() {
  const probe = yield* Probe
  log({ ev: "hit", src: "action", rt: probe.rt, version: probe.version })
  yield* Seam.after(Effect.sync(() => log({ ev: "after", src: "action", rt: probe.rt })))
  return probe.rt
}))

const NewJob = Schema.Struct({
  type: Schema.Literals(["email", "sms"]),
  count: Schema.Int,
})

export const createJob = App.action(
  { input: NewJob, errors: [QueueFull] },
  Effect.fn("createJob")(function*(input) {
    if (input.count > 10) return yield* new QueueFull({ retryAfterMs: 500 })
    if (input.count === 7) return yield* Effect.die(new Secret({ detail: "secret-detail-123" }))
    if (input.count === 9) return yield* Nav.redirect("/")
    const probe = yield* Probe
    yield* Seam.setCookie("last-job", `${input.type}-${input.count}`)
    return { id: `${probe.rt}-${input.type}-${input.count}` }
  }),
)
