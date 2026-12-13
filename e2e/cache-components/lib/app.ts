import { Seam } from "effect-seam"
import { Layer, Tracer } from "effect"

// Seam.prerenderClock keeps Effect's spans and logs off Date.now().
export const App = Seam.make(Seam.prerenderClock, { key: "cc" })

// The same, with a tracer backend installed, so seam opens a span per entry.
const Spans = Layer.succeed(Tracer.Tracer, Tracer.make({ span: (options) => new Tracer.NativeSpan(options) }))
export const Traced = Seam.make(Layer.mergeAll(Seam.prerenderClock, Spans), { key: "cc-traced" })
