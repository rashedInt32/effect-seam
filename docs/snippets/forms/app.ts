// lib/app.ts
import { Seam } from "effect-seam"
import { MembersLive } from "@/lib/members"

export const App = Seam.make(MembersLive)
