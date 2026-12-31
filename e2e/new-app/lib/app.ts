import { Seam } from "effect-seam"
import { Layer } from "effect"

// What a new user writes first. Nothing here is for Cache Components.
export const App = Seam.make(Layer.empty)
