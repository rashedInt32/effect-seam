import { Effect, Schema } from "effect"
import { App } from "@/lib/app"
import { leaveTicking, Ticker } from "@/lib/ticker"

const Query = Schema.Struct({ from: Schema.Literals(["handler", "service"]) })

// [32] A fiber the handler leaves running must stop when the handler ends.
export const GET = App.route({ searchParams: Query }, Effect.fn("ForkRoute")(function*(_request, { searchParams: { from } }) {
  if (from === "handler") yield* leaveTicking(from)
  else yield* Ticker.use((ticker) => ticker.leaveTicking(from)).pipe(Effect.timeout("5 seconds"), Effect.orDie)
  return new Response(from)
}))
