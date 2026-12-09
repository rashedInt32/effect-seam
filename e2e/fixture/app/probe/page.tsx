import { Seam } from "@rashed.parvez/seam"
import { Effect } from "effect"
import { App } from "@/lib/app"
import { log } from "@/lib/log"
import { Probe } from "@/lib/services"
import { createJob, ping } from "./actions"
import { ClientForm } from "./ClientForm"

// Reads a request header, so it is dynamic.
export default App.page(Effect.fn("ProbePage")(function*() {
  const probe = yield* Probe
  const who = (yield* Seam.header("x-who")) ?? "anon"
  log({ ev: "hit", src: "page", rt: probe.rt, version: probe.version })
  return (
    <main>
      <pre id="probe">{JSON.stringify({ rt: probe.rt, version: probe.version, who })}</pre>
      <form action={ping}>
        <button type="submit">ping</button>
      </form>
      <form action={createJob}>
        <input name="type" defaultValue="email" />
        <input name="count" defaultValue="1" />
        <button type="submit">create</button>
      </form>
      <ClientForm />
    </main>
  )
}))
