import { ActionResult } from "effect-seam/client"
import { SeamTest } from "effect-seam/testing"
import { expect, it } from "vitest"
import { signUp } from "./actions"

const person = { password: "correct horse", plan: "free", news: true } as const

it("says an email is taken", async () => {
  const outcome = await SeamTest.action(signUp, {
    ...person,
    email: "ada@example.com",
  })
  if (outcome._tag !== "Result") throw new Error("expected a result")
  const errors = ActionResult.fieldErrors(outcome.result)
  expect(errors.email).toEqual(["Already taken"])
})

it("signs up someone new", async () => {
  const outcome = await SeamTest.action(signUp, {
    ...person,
    email: "grace@example.com",
  })
  expect(outcome).toMatchObject({ result: { _tag: "Success" } })
})
