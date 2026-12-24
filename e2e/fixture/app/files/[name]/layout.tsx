import { Effect, Schema } from "effect"
import { App } from "@/lib/app"

export default App.layout(
  { params: Schema.Struct({ name: Schema.String }) },
  ({ children, params }) => Effect.succeed(<section>{`layout=${params.name};`}{children}</section>),
)
