# Testing

Most tests target the programs your entry points call. Programs are plain Effects, so you test them with layers. `effect-seam/testing` covers the entry points too.

## Code that reads the request

`Seam.testLayer` stands in for the request. It provides `RequestContext`, `CookieWriter`, `CacheWriter` and `ActionResponse` from plain values. Cookies you write in the test read back through `Seam.cookie`.

Say a program greets the caller and remembers them in a cookie:

<<< @/snippets/testing/greeting.ts

Test it with `@effect/vitest`:

<<< @/snippets/testing/greeting.test.ts

`Seam.testLayer` takes `headers` and `cookies`, both optional. Vitest needs no extra config to import seam. `SeamTest.testLayer` from `effect-seam/testing` is the same layer.

## App services

Provide them the same way, with the real layer or a test one:

<<< @/snippets/testing/jobs.test.ts

## The entry points themselves

`effect-seam/testing` calls your exports in a unit test, with no Next.js server. Run it without the `react-server` resolve condition, which plain Node can't load seam under. See [Gotchas](../reference/faq).

<<< @/snippets/testing/job-page.test.ts

Each call takes a fake request: `headers` and `cookies`, both optional. `Seam.header` and `Seam.cookie` read them, and `Seam.setCookie` writes the jar.

| Call | Gives back |
| --- | --- |
| `SeamTest.page(Page, { params, searchParams })` | `Rendered` with the node, or `Navigated` |
| `SeamTest.layout(Layout, { params, children, slots })` | `Rendered` with the node, or `Navigated` |
| `SeamTest.component(Component, props)` | `Rendered` with the node, or `Navigated` |
| `SeamTest.fn(generateMetadata, [props])` | `Returned` with the value, or `Navigated` |
| `SeamTest.action(action, input)` | `Result` with the `ActionResult`, or `Navigated`, plus `cookies` and `cache` |
| `SeamTest.route(GET, request, { params })` | the `Response`, plus `cookies` and `cache` |

- `Navigated` carries the `Nav` value, like `{ kind: "redirect", url: "/login" }`. A params schema that fails gives `notFound`.
- `params` are plain values, such as `a b`. seam encodes them for a page and a layout, as Next.js does.
- Cookies and the `cookie` header are one thing, as in a real request. A `cookie` header fills the jar, and `cookies` show in the header.
- `cookies` is the jar after the call: what you passed in, with the action's writes applied.
- `cache` lists the cache calls the call made, such as `updateTag`, in order.
- `SeamTest.action` takes data or a `FormData`, as the browser sends it.
- `SeamTest.fn` takes an `App.fn` export and its arguments as a list, such as `[{ params: Promise.resolve({ id: "1" }) }]`.
- `SeamTest.route` takes a `Request`, or a URL for a GET. Its `headers` are added to the request the handler sees.
- `Seam.after` tasks run before the call returns, so you can check what they did. As in Next.js, they cannot set cookies or call `refresh`, and after a page they cannot read the request. Such a task fails and is reported as entry `"after"`.
- A failure nobody handled rejects the promise, as it would throw in Next.js.

Next.js's own `redirect()` inside an Effect still throws Next's error here. Use `Nav.redirect` to get a value back.

## Tests that mock Next.js

`vi.mock("next/cache")` and `vi.mock("next/navigation")` have no effect on seam by default. Vitest leaves packages in `node_modules` alone, so seam gets the real module. Have Vitest process seam, and it gets your mock:

```ts
// vitest.config.ts
export default defineConfig({
  test: { server: { deps: { inline: ["effect-seam"] } } },
})
```

In new tests, `SeamTest` records cache calls and navigation without any mock.

A `Response` can be read once. If a mock returns the same `Response` object for several calls, a seam route answers 500 from the second on. Return a new one each time.

## The whole app

To cover what only Next.js does, such as rendering HTML or caching, run the app with `next dev` or `next start` and call it over HTTP.
