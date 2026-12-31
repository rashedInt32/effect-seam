import { Seam } from "effect-seam"
import { Effect } from "effect"
import { HttpClient } from "effect/http"
import { Suspense } from "react"
import { App } from "@/lib/app"
import { UPSTREAM } from "@/lib/upstream"

// Reads the visitor's cookie, then calls out. HttpClient sends trace ids with
// every request. With Partial Prefetching, next start prerenders this part on
// each visit and each prefetch, so a mistake here passes the build.
const Visitor = App.component(Effect.fn("Visitor")(function*() {
  const name = (yield* Seam.cookie("name")) ?? "nobody"
  const response = yield* HttpClient.get(`${UPSTREAM}/visitor`)
  const body = yield* response.text
  yield* Effect.log("greeted")
  return <p id="visitor">{`${name} ${body}`}</p>
}, Effect.withLogSpan("visitor")))

export default function VisitorPage() {
  return (
    <main>
      <Suspense fallback={<p>Loading</p>}>
        <Visitor />
      </Suspense>
    </main>
  )
}
