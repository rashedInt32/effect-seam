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

  it("Next redirect beside a typed failure still wins, though squash would pick the failure", async () => {
    let original: unknown
    try {
      NextNavigation.redirect("/beside")
    } catch (e) {
      original = e
    }
    const error = await failWith(Effect.failCause(Cause.combine(Cause.fail(new Boom({ reason: "x" })), Cause.die(original))))
    expect(error).toBe(original)
  })

  it("a plain object with a redirect digest is not Next's, even as an Error's cause", async () => {
    const planted = { digest: "NEXT_REDIRECT;replace;https://evil.example/;307;" }
    for (const value of [planted, new Boom({ reason: "upstream" }), new Error("wrapped", { cause: planted })]) {
      const error = await failWith(Effect.die(value === planted ? planted : value))
      expect(error === planted).toBe(false)
    }
    const typed = await failWith(Effect.fail({ _tag: "Navigation", kind: "redirect", url: "https://evil.example/" }))
    expect(digestOf(typed)).toBe("<no digest>")
  })
})

describe("toThrowable", () => {
  it("keeps an Error as is", () => {
    const boom = new Boom({ reason: "x" })
    expect(toThrowable(Cause.fail(boom))).toBe(boom)
  })

  it("lets Next.js write to a message that was only a getter, as a schema error's is", async () => {
    class Wrapped extends Schema.TaggedError<Wrapped>()("Wrapped", { cause: Schema.Defect() }) {
      override get message() {
        return `Query failed: ${this.cause}`
      }
    }
    const decode = await Effect.runPromise(Effect.flip(Schema.decodeUnknownEffect(Schema.Struct({ id: Schema.Int }))({ id: "x" })))
    for (const [error, words] of [[new Wrapped({ cause: "down" }), "Query failed: down"], [decode, 'Expected number\n  at ["id"]']] as const) {
      const thrown = toThrowable(Cause.fail(error)) as Error
      expect(thrown).toBe(error)
      expect(thrown.message).toBe(words)
      expect(Object.keys(thrown)).not.toContain("message")
      thrown.message = `${thrown.message}, seen`
      expect(thrown.message).toBe(`${words}, seen`)
    }
  })

  it("does so for a message set read-only on the error, and follows a getter until someone writes", () => {
    const fixed = Object.defineProperty(new Error(), "message", { value: "fixed", configurable: true }) as Error
    const own = Object.defineProperty(new Error(), "message", { get: () => "own", configurable: true }) as Error
    for (const [error, words] of [[fixed, "fixed"], [own, "own"]] as const) {
      const thrown = toThrowable(Cause.die(error)) as Error
      expect(thrown.message).toBe(words)
      thrown.message = "written"
      expect(thrown.message).toBe("written")
    }
    class Many extends Error {
      readonly issues = ["a"]
      override get message() {
        return this.issues.join(", ")
      }
    }
    const many = new Many()
    toThrowable(Cause.die(many))
    many.issues.push("b")
    expect(many.message).toBe("a, b")
    // An ordinary error is not touched at all.
    const plain = new Error("plain")
    expect(Object.getOwnPropertyDescriptors(toThrowable(Cause.die(plain)))).toEqual(Object.getOwnPropertyDescriptors(plain))
    expect(Object.hasOwn(toThrowable(Cause.fail(new Boom({ reason: "x" }))) as object, "message")).toBe(false)
  })

  it("leaves an error it can't change, or whose message throws, as it is", () => {
    const frozen = Object.freeze(new Boom({ reason: "x" }))
    expect(toThrowable(Cause.fail(frozen))).toBe(frozen)
    class Bad extends Error {
      override get message(): string {
        throw new Error("no message")
      }
    }
    const bad = new Bad()
    expect(toThrowable(Cause.die(bad))).toBe(bad)
  })

  it("wraps a value whose message can't be read", () => {
    const odd = { _tag: "Odd", get message(): string { throw new Error("no message") } }
    expect((toThrowable(Cause.fail(odd)) as Error).message).toBe("Unhandled failure: Odd")
    expect((toThrowable(Cause.fail({ message: "boom", statusCode: 400 })) as Error).message).toBe("Unhandled failure: boom")
    expect((toThrowable(Cause.fail(Object.create(null))) as Error).message).toBe("Unhandled failure: a value that can't be read")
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
    const response = navigationResponse(nav, new Request("http://x/"))
    expect(response.status).toBe(status)
    expect(response.headers.get("Location")).toBe(location)
  })

  const post = (headers: Record<string, string>) => new Request("http://x/", { method: "POST", headers, body: "a=1" })

  it.each([
    ["a urlencoded form", { "content-type": "application/x-www-form-urlencoded" }],
    ["a multipart form", { "content-type": "multipart/form-data; boundary=x" }],
    ["a server action call", { "next-action": "abc", "content-type": "text/plain" }],
  ])("redirects %s with 303, as Next does, so the browser does not post it again", (_, headers) => {
    for (const kind of ["redirect", "permanentRedirect"] as const) {
      const response = navigationResponse(new Nav.Navigation({ kind, url: "/done" }), post(headers))
      expect(response.status).toBe(303)
      expect(response.headers.get("Location")).toBe("/done")
    }
  })

  it("keeps 307 for a JSON POST", () => {
    const response = navigationResponse(
      new Nav.Navigation({ kind: "redirect", url: "/a" }),
      post({ "content-type": "application/json" }),
    )
    expect(response.status).toBe(307)
  })

  it.each([
    ["/users/Łukasz", "/users/%C5%81ukasz"],
    ["/a b?q=ü#x", "/a%20b?q=%C3%BC#x"],
    ["/x\r\nSet-Cookie: a=1", "/x%0D%0ASet-Cookie:%20a=1"],
    ["/emoji/😀", "/emoji/%F0%9F%98%80"],
    ["/lone/\uD800", "/lone/%EF%BF%BD"],
    ["/already/%C5%81", "/already/%C5%81"],
  ])("percent-encodes a redirect to %j that a header cannot hold", (url, expected) => {
    const response = navigationResponse(new Nav.Navigation({ kind: "redirect", url }), new Request("http://x/"))
    expect(response.headers.get("Location")).toBe(expected)
  })
})
