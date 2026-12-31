// lib/app.ts
import { Seam } from "effect-seam"
import { TodosLive } from "./todos"

// One app for the project. Add services with Layer.mergeAll as you grow.
export const App = Seam.make(TodosLive)
