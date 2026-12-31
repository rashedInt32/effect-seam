import { SeamTest } from "effect-seam/testing"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { App } from "../lib/app"
import { NewWebhook } from "./new-webhook"

const NAME = "Name is required, up to 100 characters"

it.each([
  ["missing", { url: "u" }, NAME],
  ["not a string", { name: 1, url: "u" }, NAME],
  ["empty", { name: "", url: "u" }, NAME],
  ["too long", { name: "x".repeat(101), url: "u" }, NAME],
  ["an empty note", { name: "x", url: "u", note: "" }, "Note can't be empty"],
  ["a note of the wrong type", { name: "x", url: "u", note: 1 }, "Note can't be empty"],
])("%s gives the field's one message", async (_name, input, message) => {
  const save = App.action({ input: NewWebhook }, () => Effect.void)
  const outcome = await SeamTest.action(save, input as never)
  expect(outcome).toMatchObject({
    result: { _tag: "Failure", error: { issues: [{ message }] } },
  })
})
