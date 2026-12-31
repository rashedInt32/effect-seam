import { Seam } from "effect-seam"
import { Layer, Tracer } from "effect"
import { FetchHttpClient } from "effect/http"
import { log } from "./log"

// What a new user writes first. Nothing here is for Cache Components.
export const App = Seam.make(FetchHttpClient.layer)

/** Reads its ids when it ends, as Effect's OtlpTracer does. */
class ExportedSpan extends Tracer.NativeSpan {
  override end(...args: Parameters<Tracer.NativeSpan["end"]>) {
    super.end(...args)
    log({ ev: "span", name: this.name, traceId: this.traceId, spanId: this.spanId })
  }
}
const Exporter = Layer.succeed(Tracer.Tracer, Tracer.make({ span: (options) => new ExportedSpan(options) }))

/** The same app with a tracer that exports its spans. */
export const Traced = Seam.make(Layer.mergeAll(FetchHttpClient.layer, Exporter), { key: "traced" })
