// SPEC D49: Form.invalid blames a field from the app's own code.
import { afterEach, describe, expect, it, vi } from "@effect/vitest"
import { Cause, Context, Effect, Exit, Layer, Schema } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { ActionResult, Form, Seam } from "../src/index.ts"
import { inRequest, thrown } from "./helpers.ts"

afterEach(() => {
  Runtime.resetAll()
  vi.restoreAllMocks()
})

const SignUp = Schema.Struct({
  email: Schema.String,
  address: Schema.optional(Schema.Struct({ zip: Schema.String })),
  tags: Schema.optional(Schema.Array(Schema.String)),
})
const input = { email: "a@x" }
const noParams = { params: Promise.resolve({}) }

class Users extends Context.Service<Users, {
  readonly claim: (email: string) => Effect.Effect<void, Form.Invalid<"email">>
}>()("invalid/Users") {}
const UsersLive = Layer.succeed(Users, Users.of({ claim: () => Form.invalid({ email: "Already taken" }) }))

/** An error as another copy of seam makes it: another class, the same mark. */
const fromAnotherCopy = (issues: ReadonlyArray<object> = [{ path: ["email"], message: "Already taken" }]) =>
  Object.assign(new Error(), { _tag: "InvalidInput", issues, [Symbol.for("effect-seam/invalid")]: true })

/** An app's own error that looks just like it, with a detail nobody should see. */
class InvalidInput extends Schema.TaggedError<InvalidInput>()("InvalidInput", {
  issues: Schema.Array(Schema.Struct({ path: Schema.Array(Schema.String), message: Schema.String })),
}) {}
const ownError = () => new InvalidInput({ issues: [{ path: ["email"], message: "column hash of pg-7.internal" }] })

const reporter = () => {
  const heard: Array<unknown> = []
  return { heard, layer: Layer.succeed(Seam.ErrorReporter, Seam.ErrorReporter.of({ report: (r) => Effect.sync(() => heard.push(r)) })) }
}

describe("Form.invalid in an action", () => {
  it("lands in fieldErrors, from a service too, and is no fault", async () => {
    const { heard, layer } = reporter()
    const App = Seam.make(Layer.merge(UsersLive, layer))
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    const action = App.action({ input: SignUp }, Effect.fn(function*({ email }) {
      const users = yield* Users
      yield* users.claim(email)
      return "made"
    }))
    const result = await inRequest({}, () => action(input))
    expect(result).toEqual({ _tag: "Failure", error: { _tag: "InvalidInput", issues: [{ path: ["email"], message: "Already taken" }] } })
    expect(Object.getPrototypeOf((result as ActionResult.Failure<object>).error)).toBe(Object.prototype)
    expect(ActionResult.fieldErrors(result)).toEqual({ email: ["Already taken"] })
    expect(heard).toEqual([])
    expect(log).not.toHaveBeenCalled()
  })

  it.each([
    [{ email: "No" }, [{ path: ["email"], message: "No" }]],
    [{ email: ["No", "Never"] }, [{ path: ["email"], message: "No" }, { path: ["email"], message: "Never" }]],
    [{ "": "Closed today" }, [{ path: [], message: "Closed today" }]],
    [{ "address[zip]": "No such place" }, [{ path: ["address", "zip"], message: "No such place" }]],
    [{ "tags[0]": "No" }, [{ path: ["tags", 0], message: "No" }]],
    [{ "rows[2][name]": "No" }, [{ path: ["rows", 2, "name"], message: "No" }]],
    // A JSON field can have a dot in its name. The schema's own failure names it so too.
    [{ "user.name": "No" }, [{ path: ["user.name"], message: "No" }]],
    [{ email: undefined, "": "Closed" }, [{ path: [], message: "Closed" }]],
  ] as const)("reads %j", async (messages, issues) => {
    const exit = await Effect.runPromiseExit(Form.invalid(messages))
    const error = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined
    expect(error).toMatchObject({ _tag: "InvalidInput", issues })
    expect(Object.keys(ActionResult.fieldErrors(ActionResult.failure(error)))).toEqual(Object.keys(messages).filter((key) => (messages as Record<string, unknown>)[key] !== undefined))
  })

  it.each([[{}], [{ email: undefined }], [{ email: [] }]])("dies when it says nothing, as %j does", async (messages) => {
    const exit = await Effect.runPromiseExit(Form.invalid(messages as Record<string, string>))
    const cause = Exit.isFailure(exit) ? exit.cause : Cause.empty
    expect(cause.reasons.every(Cause.isDieReason)).toBe(true)
    expect(String(Cause.squash(cause))).toContain("seam: Form.invalid got no message")
  })

  it("is known by its mark, which another copy of seam gives too", async () => {
    const action = Seam.make(Layer.empty).action({ input: SignUp }, () => Effect.fail(fromAnotherCopy()) as Effect.Effect<never>)
    expect(ActionResult.fieldErrors(await inRequest({}, () => action(input)))).toEqual({ email: ["Already taken"] })
  })

  it.each([
    ["an error of the app's own with the same tag and shape", ownError()],
    ["JSON that an upstream server sent", { _tag: "InvalidInput", issues: [{ path: ["email"], message: "internal detail" }] }],
  ])("is not %s, which stays a fault", async (_name, error) => {
    const { heard, layer } = reporter()
    const action = Seam.make(layer).action({ input: SignUp }, () => Effect.fail(error) as Effect.Effect<never>)
    await thrown(() => inRequest({}, () => action(input)))
    expect(heard).toHaveLength(1)
  })

  it("stays a fault beside a defect", async () => {
    const { heard, layer } = reporter()
    const App = Seam.make(layer)
    const both = Effect.failCause(Cause.combine(Cause.fail(fromAnotherCopy()), Cause.die(new Error("bug")))) as Effect.Effect<never>
    await thrown(() => inRequest({}, () => App.action({ input: SignUp }, () => both)(input)))
    expect(heard).toHaveLength(1)
  })

  it("gives every message when two checks fail at once", async () => {
    const App = Seam.make(Layer.empty)
    const both = Effect.failCause(Cause.combine(
      Cause.fail(fromAnotherCopy()),
      Cause.fail(fromAnotherCopy([{ path: [], message: "Closed" }])),
    )) as Effect.Effect<never>
    expect(ActionResult.fieldErrors(await inRequest({}, () => App.action({ input: SignUp }, () => both)(input))))
      .toEqual({ email: ["Already taken"], "": ["Closed"] })
  })

  it("leaves a declared error with that tag as it was", async () => {
    const action = Seam.make(Layer.empty).action({ errors: [InvalidInput] }, Effect.fail(ownError()))
    expect(await inRequest({}, () => action())).toEqual({ _tag: "Failure", error: { ...ownError(), _tag: "InvalidInput" } })
  })

  it("can be caught by its tag", async () => {
    const caught = Form.invalid({ email: "x" }).pipe(Effect.catchTag("InvalidInput", (e) => Effect.succeed(e.issues.length)))
    expect(await Effect.runPromise(caught)).toBe(1)
  })
})

describe("Form.invalid in a route", () => {
  const request = () => new Request("http://x/u", { method: "POST", body: JSON.stringify(input), headers: { "content-type": "application/json" } })

  it("answers the usual 400, unlogged and unreported", async () => {
    const { heard, layer } = reporter()
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    const App = Seam.make(Layer.merge(UsersLive, layer))
    const POST = App.route({ body: SignUp }, Effect.fn(function*(_request, { body }) {
      const users = yield* Users
      yield* users.claim(body.email)
      return new Response()
    }))
    const response = await inRequest({}, () => POST(request(), noParams))
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ _tag: "InvalidInput", issues: [{ path: ["email"], message: "Already taken" }] })
    expect(heard).toEqual([])
    expect(log).not.toHaveBeenCalled()
  })

  it("goes to errorResponse as invalidInput, with its issues", async () => {
    const { heard, layer } = reporter()
    const App = Seam.make(layer, { errorResponse: ({ issues, reason, status }) => Response.json({ issues, reason }, { status }) })
    const POST = App.route({ body: SignUp }, () => Form.invalid({ email: "Already taken" }))
    const response = await inRequest({}, () => POST(request(), noParams))
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ reason: "invalidInput", issues: [{ path: ["email"], message: "Already taken" }] })
    expect(heard).toEqual([])
  })

  it("leaves an error of the app's own with the same tag a 500, reported and unseen", async () => {
    const { heard, layer } = reporter()
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(console, "log").mockImplementation(() => {})
    const POST = Seam.make(layer).route({ body: SignUp }, () => Effect.fail(ownError()))
    const response = await inRequest({}, () => POST(request(), noParams))
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain("pg-7")
    expect(heard).toHaveLength(1)
  })

  it("does not hide a defect beside it", async () => {
    const { heard, layer } = reporter()
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(console, "log").mockImplementation(() => {})
    const both = Effect.failCause(Cause.combine(Cause.fail(fromAnotherCopy()), Cause.die(new Error("bug")))) as Effect.Effect<never>
    const response = await inRequest({}, () => Seam.make(layer).route({ body: SignUp }, () => both)(request(), noParams))
    expect(response.status).toBe(500)
    expect(heard).toHaveLength(1)
  })
})

describe("fieldErrors", () => {
  it("gives the same object for the same state, so a library that compares can tell", () => {
    const state = ActionResult.failure({ _tag: "InvalidInput" as const, issues: [{ path: ["email"], message: "x" }] })
    expect(ActionResult.fieldErrors(state)).toBe(ActionResult.fieldErrors(state))
    expect(ActionResult.fieldErrors({ ...state })).not.toBe(ActionResult.fieldErrors(state))
  })
})
