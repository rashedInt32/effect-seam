import { Seam } from "effect-seam"
import { Effect, Schema } from "effect"
import type { Metadata } from "next"
import { App } from "@/lib/app"
import { log } from "@/lib/log"

const Query = Schema.Struct({ n: Schema.String })

// One load per request, shared by the page and its metadata.
const load = Seam.cached((n: string) =>
  Effect.sync(() => {
    log({ ev: "cached-load", n })
    return { title: `Item ${n}` }
  })
)

export const generateMetadata = App.fn({ searchParams: Query }, ({ searchParams }) =>
  Effect.map(load(searchParams.n), (item): Metadata => ({ title: item.title })))

export default App.page({ searchParams: Query }, ({ searchParams }) =>
  Effect.map(load(searchParams.n), (item) => <main id="item">{item.title}</main>))
