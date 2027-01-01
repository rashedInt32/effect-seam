// lib/app.ts
import { Seam } from "effect-seam"
import { Effect } from "effect"
import { JobsLive } from "@/lib/jobs"

const german: Partial<Record<Seam.InputRule, string>> = {
  required: "Pflichtfeld",
  number: "Bitte eine Zahl eingeben",
}

// Runs only when an input is wrong. Here it follows the visitor's language.
const messages = Effect.map(
  Seam.cookie("language"),
  (language): Seam.InputMessages => ({ rule, values }) => {
    if (language !== "de") return undefined
    if (rule === "minLength") return `Mindestens ${values.min} Zeichen`
    return german[rule]
  },
)

export const App = Seam.make(JobsLive, { messages })
