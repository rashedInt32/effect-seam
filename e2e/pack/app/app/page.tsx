import { Seam } from "@rashed.parvez/seam"
import { Effect } from "effect"
import { App, Counter } from "@/lib/app"
import { Bump } from "./Bump"

export default App.page(Effect.gen(function*() {
  const who = (yield* Seam.header("x-who")) ?? "anon"
  const n = yield* (yield* Counter).next
  return (
    <main>
      <p id="greeting">hello {who} #{n}</p>
      <Bump />
    </main>
  )
}))
