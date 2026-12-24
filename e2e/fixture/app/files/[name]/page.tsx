import { Effect, Schema } from "effect"
import { App } from "@/lib/app"

export const dynamic = "force-dynamic"

const Params = Schema.Struct({ name: Schema.String })

// Next.js passes the page its param percent-encoded, and generateMetadata the
// same param decoded. Under seam both read one value.
export default App.page({ params: Params }, ({ params }) => Effect.succeed(<main>{`page=${params.name};`}</main>))

export const generateMetadata = App.fn({ params: Params }, ({ params }) => Effect.succeed({ title: `meta=${params.name};` }))
