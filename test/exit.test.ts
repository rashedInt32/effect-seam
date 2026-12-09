import { describe, expect, it } from "@effect/vitest"
import { Cause, Effect, Exit, Schema } from "effect"
import * as NextNavigation from "next/navigation"
import { navigationResponse, throwFailure, toThrowable } from "../src/internal/exit.ts"
import * as Nav from "../src/Nav.ts"
import { digestOf } from "./helpers.ts"

class Boom extends Schema.TaggedError<Boom>()("Boom", { reason: Schema.String }) {}

const failWith = async <E>(effect: Effect.Effect<unknown, E>): Promise<unknown> => {
  const exit = await Effect.runPromiseExit(effect)
  if (Exit.isSuccess(exit)) throw new Error("expected failure")
  try {
    throwFailure(exit.cause)
  } catch (error) {
    return error
  }
  throw new Error("throwFailure returned")
}

describe("navigation through throwFailure", () => {
  it("redirect becomes Next's redirect error", async () => {
    const error = await failWith(Nav.redirect("/login"))
    expect(digestOf(error)).toMatch(/^NEXT_REDIRECT;replace;\/login;307;/)
  })

  it("redirect with replace false pushes", async () => {
    const error = await failWith(Nav.redirect("/a", { replace: false }))
    expect(digestOf(error)).toMatch(/^NEXT_REDIRECT;push;\/a;307;/)
  })

  it("permanentRedirect with replace false pushes", async () => {
    const error = await failWith(Nav.permanentRedirect("/b", { replace: false }))
    expect(digestOf(error)).toMatch(/^NEXT_REDIRECT;push;\/b;308;/)
  })

  it("permanentRedirect uses 308", async () => {
    const error = await failWith(Nav.permanentRedirect("/new"))
    expect(digestOf(error)).toMatch(/^NEXT_REDIRECT;replace;\/new;308;/)
  })

  it.each([
    ["notFound", Nav.notFound, "404"],
    ["forbidden", Nav.forbidden, "403"],
    ["unauthorized", Nav.unauthorized, "401"],
  ] as const)("%s becomes Next's HTTP fallback error", async (_, effect, status) => {
    const error = await failWith(effect)
    expect(digestOf(error)).toBe(`NEXT_HTTP_ERROR_FALLBACK;${status}`)
  })

  it("catchTag for another error does not catch Navigation", async () => {
    const program = Nav.notFound.pipe(
      Effect.flatMap(() => Effect.fail(new Boom({ reason: "x" }))),
      Effect.catchTag("Boom", () => Effect.succeed("caught")),
    )
    const error = await failWith(program)
    expect(digestOf(error)).toBe("NEXT_HTTP_ERROR_FALLBACK;404")
  })
})

describe("safety net for Next's own errors", () => {
  it("Next redirect thrown inside Effect.sync is rethrown as the same object", async () => {
    let original: unknown
    const error = await failWith(Effect.sync(() => {
      try {
        NextNavigation.redirect("/x")
      } catch (e) {
        original = e
        throw e
      }
    }))
    expect(error).toBe(original)
  })

  it("Next redirect wrapped by tryPromise is unwrapped from the cause chain", async () => {
    const error = await failWith(Effect.tryPromise(async () => NextNavigation.redirect("/wrapped")))
    expect(digestOf(error)).toMatch(/^NEXT_REDIRECT;replace;\/wrapped;307;/)
  })
})

describe("toThrowable", () => {
  it("keeps an Error as is", () => {
    const boom = new Boom({ reason: "x" })
    expect(toThrowable(Cause.fail(boom))).toBe(boom)
  })

  it("wraps a non-Error with its tag and keeps it as cause", () => {
    const thrown = toThrowable(Cause.fail({ _tag: "Plain" })) as Error
    expect(thrown).toBeInstanceOf(Error)
    expect(thrown.message).toBe("Unhandled failure: Plain")
    expect(thrown.cause).toEqual({ _tag: "Plain" })
  })
})

describe("navigationResponse for route handlers", () => {
  it.each([
    [new Nav.Navigation({ kind: "redirect", url: "/a" }), 307, "/a"],
    [new Nav.Navigation({ kind: "permanentRedirect", url: "/b" }), 308, "/b"],
    [new Nav.Navigation({ kind: "notFound" }), 404, null],
    [new Nav.Navigation({ kind: "forbidden" }), 403, null],
    [new Nav.Navigation({ kind: "unauthorized" }), 401, null],
  ])("%s", (nav, status, location) => {
    const response = navigationResponse(nav)
    expect(response.status).toBe(status)
    expect(response.headers.get("Location")).toBe(location)
  })
})
