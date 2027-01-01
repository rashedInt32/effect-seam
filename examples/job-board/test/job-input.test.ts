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
  // The form shows the first message of each.
  expect([errors.title?.[0], errors.salaryMax?.[0], errors.kind?.[0]]).toEqual([
    "Required",
    "Must be a number",
    "Must be one of: full-time, part-time, contract",
  ])
})

it.each(["45000", "45,000", "45.000", "45 000", "€45000", "€ 45.000"])(
  "reads %s as forty-five thousand",
  async (salaryMin) => {
    expect(await send({ salaryMin })).toMatchObject({ value: { salaryMin: 45_000 } })
  },
)

it.each([
  ["45k", "Must be a number"],
  ["4,50,000", "Must be a number"],
  ["45.5", "Must be a whole number"],
  ["-5", "Must be between 1 and 10000000"],
])("doesn't guess what %s means", async (salaryMin, says) => {
  const errors = ActionResult.fieldErrors(await send({ salaryMin }))
  expect(errors.salaryMin?.[0]).toBe(says)
})
