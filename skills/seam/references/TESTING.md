# Testing

Test the programs your entry points call, with layers. `Seam.testLayer` stands in for the request: it provides `RequestContext` and `CookieWriter` from plain values. Cookies written in the test are readable back through `Seam.cookie`.

```ts
// lib/greeting.ts
import { Seam } from "@rashed.parvez/seam"
import { Effect } from "effect"

export const greeting = Effect.gen(function*() {
  const who = (yield* Seam.header("x-who")) ?? "there"
  yield* Seam.setCookie("greeted", who)
  return `hello ${who}`
})
```

```ts
// lib/greeting.test.ts
import { describe, expect, it } from "@effect/vitest"
import { Seam } from "@rashed.parvez/seam"
import { Effect } from "effect"
import { greeting } from "./greeting"

describe("greeting", () => {
  it.effect("greets the caller from the x-who header", () =>
    Effect.gen(function*() {
      expect(yield* greeting).toBe("hello ada")
      expect(yield* Seam.cookie("greeted")).toBe("ada")
    }).pipe(Effect.provide(Seam.testLayer({ headers: { "x-who": "ada" } }))))
})
```

Provide the app's services the same way, with the real layer or a test one. Vitest needs no extra config to import seam.

The wrappers themselves (`App.page`, `App.action`, `App.route`) read the live request through `next/headers`, which exists only inside a Next.js request. Cover them by running the app with `next dev` or `next start` and calling it over HTTP.
