// What the form says when something is wrong, and what the server reads.
import { JobInput } from "@/lib/jobs/schema"
import { Seam } from "effect-seam"
import { ActionResult } from "effect-seam/client"
import { SeamTest } from "effect-seam/testing"
import { Effect, Layer } from "effect"
import { expect, it } from "vitest"

const App = Seam.make(Layer.empty)
const read = App.action({ input: JobInput }, (job) => Effect.succeed(job))

const send = async (fields: Record<string, string>) => {
  const form = new FormData()
  const all = {
    title: "Kite maker",
    company: "Upwind",
    location: "Tarifa",
    kind: "contract",
    salaryMin: "",
    salaryMax: "",
    description: "Make kites.",
    ...fields,
  }
  for (const [name, value] of Object.entries(all)) form.append(name, value)
  const outcome = await SeamTest.action(read, form)
  if (outcome._tag !== "Result") throw new Error("expected a result")
  return outcome.result
}

it("reads a form", async () => {
  expect(await send({ title: "  Kite maker ", salaryMin: "900", remote: "on" })).toMatchObject({
    value: { title: "Kite maker", salaryMin: 900, salaryMax: undefined, remote: true },
  })
})

it("says what is wrong at each field", async () => {
  const errors = ActionResult.fieldErrors(
    await send({ title: "", salaryMax: "lots", kind: "hobby" }),
  )
  expect(errors).toMatchObject({
    title: ["Required"],
    salaryMax: ["Must be a number"],
    kind: ["Must be one of: full-time, part-time, contract"],
  })
})
