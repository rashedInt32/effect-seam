# Testing

Test the programs your entry points call, with layers. `Seam.testLayer` stands in for the request: it provides `RequestContext`, `CookieWriter`, `CacheWriter` and `ActionResponse` from plain values. Cookies written in the test are readable back through `Seam.cookie`.

```ts
// lib/greeting.ts
import { Seam } from "effect-seam"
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
import { Seam } from "effect-seam"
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

## The entry points themselves

`effect-seam/testing` calls a page, layout, action or route export in a unit test, with a fake request and no Next.js server. Don't set the `react-server` resolve condition in Vitest: under it seam imports `next/*` without `.js`, which Node can't resolve.

```ts
// app/jobs/[id]/page.test.ts
import { expect, it } from "vitest"
import { SeamTest } from "effect-seam/testing"
import JobPage from "./page"

it("answers 404 for a missing job", async () => {
  const outcome = await SeamTest.page(JobPage, { params: { id: "nope" }, cookies: { session: "s1" } })
  expect(outcome).toMatchObject({ _tag: "Navigated", navigation: { kind: "notFound" } })
})
```

- `SeamTest.page(Page, init)` and `SeamTest.layout(Layout, init)` give `{ _tag: "Rendered", node }` or `{ _tag: "Navigated", navigation }`. `init` takes `params`, `searchParams`, `headers`, `cookies`, and for layouts `children` and `slots`.
- `params` are plain values, not percent-encoded. A `cookie` header fills the jar, and `cookies` show in the header.
- `SeamTest.component(Component, props, init)` renders an `App.component` the same way.
- `SeamTest.fn(generateMetadata, [props], init)` calls an `App.fn` export with its arguments as a list, and gives `{ _tag: "Returned", value }` or `Navigated`.
- `SeamTest.action(action, input, init)` gives `{ _tag: "Result", result }` or `Navigated`, plus `cookies`: the jar after the call, and `cache`: the cache calls it made, such as `updateTag`. `input` is data or a `FormData`.
- `SeamTest.route(GET, requestOrUrl, init)` gives `{ response, cookies, cache }`. `init.headers` are added to the request the handler sees.
- `Seam.after` tasks run before the call returns, so their effects are visible to the test. As in Next.js, they cannot set cookies or call `refresh`, and after a page they cannot read the request. Such a task fails and goes to `Seam.ErrorReporter` as entry `"after"`.
- A failure nobody handled rejects. Next's own `redirect()` still throws Next's error, so use `Nav.redirect` in code you test this way.

`vi.mock("next/cache")` and `vi.mock("next/navigation")` reach seam only when Vitest processes it: set `test.server.deps.inline: ["effect-seam"]` in `vitest.config.ts`. In new tests, use `SeamTest`, which needs no mock. A mock that returns one `Response` object for several calls makes a seam route answer 500 from the second on, so return a new one each time.

Cover what only Next.js does, such as HTML rendering or caching, with `next dev` or `next start` over HTTP.
