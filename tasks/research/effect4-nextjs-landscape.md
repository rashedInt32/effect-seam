# Effect 4 and the Next.js App Router: who else is there

Written 2026-12-09. Five agents read source code. I spot-checked the main claims in the cloned repos. Nothing was installed or run from the downloaded code, so runtime behavior below is read from source, not observed.

## Bottom line

- The Effect team has no Next.js integration, shipped or planned. Their frontend bet is Effect UI, their own framework.
- Two libraries bridge Effect 4 and the App Router today: `@prb/effect-next` and `@rpc-effect/next`. `@mcrovero/effect-nextjs` has an unpublished `effect-v4` branch.
- So "Effect 4 has no Next.js adapter" is wrong. It appears in `README.md:26`, `docs/guide/why.md:10` and `SPEC.md:18`.
- What still holds: none of the others manages the runtime across dev reloads, handles Next control flow everywhere, tests against a real `next dev`, or ships a fake request for tests. seam does all four.
- Where others lead: middleware chains, client hooks and data fetching, persistent caching, rate limiting, Next 15 support, and real users.

## The libraries

| | seam | `@prb/effect-next` | `@rpc-effect/next` | `@mcrovero/effect-nextjs` |
| --- | --- | --- | --- | --- |
| Version | 0.1.0, unpublished | 2.1.0 | 0.1.0 | 0.32.1 |
| Effect | ^4.2.0 | ^4.0.0 | ^4.2.1, as a dependency | >=3.20 <4. v4 branch unreleased |
| Next | ^16.5 | ^15 \|\| ^16 | >=15 | ^15 \|\| ^16 |
| Weekly downloads | none | 196 | 169 | 78 |
| Stars | none | 23, in a monorepo | 0 | 152 |
| Maintainers | 1 | 1 | 1 | 1 |
| First release | none | 2025-12, v4 since 2026-10-04 | 2026-12-08 | 2025-08 |
| Shape | Adapter for every App Router surface | Handler builder plus a toolbox | tRPC-style RPC on `effect/rpc` with TanStack Query | Handler builder, Effect 3 |

Other Effect 4 packages touch Next only at the edges:
- `raf-effect-atom` hydrates Effect Atoms from server components.
- `@orpc/effect` lets you write oRPC procedures in Effect. oRPC has its own Next adapters.
- A few product SDKs, such as a session kit, have small Next entry points.

None of them adapts pages, layouts, actions and routes.

## Feature by feature

| | seam | `@prb/effect-next` | `@rpc-effect/next` | `@mcrovero/effect-nextjs` |
| --- | --- | --- | --- | --- |
| Pages and layouts as Effects | `App.page`, `App.layout`, schema-decoded props | `build()` is generic, so it should work. The README doesn't show it | No. RSC prefetch and a caller instead | `build()` |
| Server actions | `App.action`: typed `Success \| Failure`, field-typed `InvalidInput` | `runServerAction`: `{ success, error }`. The error is an `Error` subclass | Encoded `Exit`, decoded on the client | `build()`. Throws |
| Route handlers | `App.route` with query and body schemas | `build()` | One RPC route | `build()` |
| Effect `HttpApi` mount | `App.api` | No | Own RPC protocol | No. Issue #48 open |
| Runtime | One per app, on `globalThis`, built lazily | One per `Next.make` call, or a `globalThis` stateful runtime | Up to three per process, one per surface | One per `Next.make` call |
| After a dev edit | New runtime. The old one drains, then disposes | Old runtime leaks. The stateful one never reloads | Old runtime leaks. Its README says so | Old runtime leaks. A dispose registry was removed in PR #44 |
| Navigate inside an Effect | Typed `Nav`, including forbidden and unauthorized | Typed `Redirect` and `NotFound` | No | `Effect.sync(redirect)`, a defect |
| Next control flow | `unstable_rethrow` on every failure and defect, through `cause` chains | Defects only. Actions swallow redirects | Not handled | Only when there is exactly one defect |
| Request access | Lazy services. Cookie writes only compile in routes and actions | Re-enters Next's private async storage. `R = never` hides the need | Headers forwarded. Cookie writes are no-ops in actions | Plain Effects. Relies on Effect 3.20 context propagation |
| Bad input | 404 for params. 400, 413, 415 or 403 for routes. `InvalidInput` for actions | Typed schema error. No status mapping | Defect over RPC. Die in actions | Typed schema error |
| Client abort stops work | Routes yes. Pages and actions no | No | Routes yes. Actions no | No |
| Caching | `Seam.cached` per render, typed revalidate, `updateTag` and `refresh` | Two `reactCache`s, a persistent cache with stale-while-revalidate, Cache-Control builders | TanStack Query | `revalidatePath` and `revalidateTag` |
| Streaming | SSE helper and client decoder | Client stream hooks | NDJSON subscriptions | None |
| Observability | A span per entry, `traceparent`, `ErrorReporter` | OTLP layer, Sentry adapter, request timing | RPC spans, `onError` | None built in |
| Middleware and auth | None. A sessions service pattern | Tag middleware with wrap and provide modes, rate limiter | `RpcMiddleware` | Tag middleware |
| Client side | `ActionResult`, `Form` and `Sse` helpers. No hooks | React hooks for Effects and Streams | Full TanStack client and hooks | None |
| Test helpers | `SeamTest` runs real exports on a fake request. `Seam.testLayer` | Exit assertions. No fake request | `@rpc-effect/test-utils` | None |
| Own tests vs a real Next | `next dev` with Turbopack and webpack, `next build` plus `start`, a pack test | Unit only. Every Next module mocked | Playwright on `next build` only | `next build` on Next 15.5. Not in CI |
| Next imports | `#next/*` map, safe for vitest and Turbopack | `.js` paths plus private `next/dist` internals. `server-only` undeclared | None at runtime | `.js` paths |

## How each one works

### `@prb/effect-next` 2.1.0

- `Next.make(tag, layer).build(fn)` wraps an Effect into an async function. It is the same builder design as effect-nextjs, ported to Effect 4. The CHANGELOG credits effect-nextjs only for its React cache package.
- Each `Next.make` call builds its own `ManagedRuntime` when the module loads. Nothing disposes it on reload (`next/src/handlers/next.ts:214`).
- `createStatefulRuntime` stores a runtime on `globalThis` and disposes it on SIGINT and SIGTERM. Since it is created only once, layer edits are ignored until restart (`next/src/runtime/index.ts:10`).
- The executor captures Next's private `workAsyncStorage` stores and re-enters them around `headers()` and `cookies()` (`next/src/internal/executor.ts:5-6`). An upgrade that moves those files breaks it.
- `runServerAction` turns every non-success exit into `{ success: false, error }`. That includes a typed `Redirect`, so actions can't navigate (`next/src/action/run-server-action.ts:23-53`). I checked this.
- `ServerActionError` extends `Data.TaggedError`, which is an `Error`. React Flight sends errors to client components as a bare reference in production, so `errorTag` likely doesn't arrive. This is read from source, not run.
- Defect messages go to the client unredacted.
- `server-only` is imported by 16 modules but is only a dev dependency. A user's vitest run hits it unless they mock it. I checked this.
- Extras: persistent cache, Cache-Control builders, rate limiter, OTLP, Sentry, request timing, client hooks.

### `@rpc-effect/next` 0.1.0

- A tRPC-style layer over Effect 4's built-in `effect/rpc`. It has no wire format of its own.
- Three surfaces: a `route.ts` handler, RSC helpers that prefetch into TanStack Query, and a server-action caller.
- Each surface builds its own `ManagedRuntime`, so one app layer can build up to three times.
- Actions return an encoded `Exit`, so typed errors survive Flight. This is the one design that matches seam's goal for actions.
- No handling of `redirect`, `notFound` or `unstable_rethrow` anywhere in `packages/*/src`. I checked this.
- Defects become `new Error(message)`, and the message reaches the browser (`packages/next/src/serverActions.ts:242-246`).
- Published two days ago. One author, 0 stars, very complete docs with an agent skill.

### `@mcrovero/effect-nextjs` 0.32.1

- Effect 3 only on npm. The `effect-v4` branch (0.33.0-rc.0, 2026-09-05) has no PR, no CI run and no release.
- `Next.make` builds a runtime per call at module load (`src/Next.ts:183`). Layers must be stateless because old runtimes are never disposed.
- The executor calls `unstable_rethrow` only when the cause holds exactly one defect, then throws a new `PrettyError` (`src/internal/executor.ts:17-25`). I checked this.
- Navigation helpers throw inside `Effect.sync`, so a `catchAllCause` swallows them. Issue #50 is open.
- 152 stars and 4 open issues. The last release was 2026-09-15. The README says "early alpha".

## Where seam stands

### What only seam does, checked in source

1. **Runtime across dev reloads.** seam swaps in a new runtime, lets the old one finish its requests, response bodies and `after` tasks, then disposes it. Every other library leaks the old runtime or never reloads.
2. **One runtime per app.** It is shared by every entry. The others build one per `Next.make` call or one per surface, so a database pool can open several times.
3. **Next control flow everywhere.** `unstable_rethrow` covers failures and defects, including wrapped `cause` chains. The others cover one defect, defects only, or nothing.
4. **Typed navigation that works in actions.** prb's actions swallow it, and rpc-effect has none.
5. **A fake request that runs the real exports.** `SeamTest` covers pages, layouts, components, actions and routes.
6. **Tests against a real `next dev`** under both bundlers, plus production and an installed tarball. No other library runs `next dev`.
7. **`HttpApi` mounting.** effect-nextjs users have asked for it in issue #48.
8. **Write rights checked at compile time.** For example, setting a cookie from a page fails to compile.

### Where others lead

- **Middleware chains.** prb and effect-nextjs have wrap and provide middleware. rpc-effect has `RpcMiddleware`. seam has none.
- **Client data.** prb has React hooks. rpc-effect has a full TanStack Query client. seam has small helpers only.
- **A toolbox.** prb has a persistent cache, Cache-Control builders, a rate limiter, and OTLP and Sentry adapters.
- **Next 15.** All three support it. seam needs 16.5.
- **Track record.** They have releases, users and issues. seam has none yet.

### Gaps nobody fills

- A `"use cache"` wrapper.
- A tested edge runtime.
- Interrupting pages and actions when the client leaves.

## Problems this review found in seam

1. **The layout guard is overstated.** `docs/guide/pages.md:42` says the layout "guards every page under `app/(signed-in)/`". Next's own auth guide says layouts don't re-render on navigation and don't stop child segments from rendering (`node_modules/next/dist/docs/app/guides/authentication.md`, "Layouts and auth checks"). A reader could ship pages with no auth check of their own. The fix is to say the layout redirects signed-out visitors, and that pages and actions must still check the session.
2. **Shutdown is overstated.** `docs/guide/runtime.md:53-54` says shutdown interrupts the worker and disposal closes pools. In production nothing disposes the runtime on SIGTERM, so layer finalizers don't run. Either add a shutdown hook, which is a design decision, or reword it.
3. **"No adapter" claims.** `README.md:26`, `docs/guide/why.md:10` and `SPEC.md:18` say Effect 4 has no Next.js adapter. This is wrong.
4. **Known limits worth stating.** Pages and actions keep running after the client leaves. In dev, a long-lived non-SSE response body keeps the old runtime alive until the client disconnects.

## A positioning line to replace "no adapter"

For the README and the Why page, in my voice:

> A few libraries bring Effect 4 to Next.js. seam covers every App Router surface with one runtime per app, and that runtime survives dev reloads cleanly. Navigation and errors stay typed from the handler to the browser, and a fake request lets you test pages and actions without a server.

And in the credits, beside effect-nextjs: `@prb/effect-next` and `rpc-effect` are worth a look too. prb brings middleware, caching and client hooks. rpc-effect brings tRPC-style calls with TanStack Query.

## Method

- **Sources read.** For each repo I name the commit or tag that was read:
  - `PaulRBerg/prb-effect` at `cbad99f`, whose `next/` matches tag `next@2.1.0`. The npm tarball was compared with it.
  - `rpc-effect/rpc-effect` at `1c35693`.
  - `mcrovero/effect-nextjs` at `e47523b`, plus branch `effect-v4` at `4ec11e2`.
  - Local copies are in `/tmp/adapter-research/`.
- **What I checked myself.** prb's action result and executor, its runtime per `Next.make`, its private imports and its `server-only` declaration. effect-nextjs's executor, `make` and v4 branch version. rpc-effect's lack of control-flow handling and its defect mapping. The npm data for `@effect/rpc-nextjs`, `@orpc/effect` and `raf-effect-atom`. seam's `pages.md` claim against Next's guide.
- **The landscape sweep.**
  - About 40 npm queries, with roughly 1,170 manifests read.
  - GitHub repo and code search. Code search returned 503 on several queries, so it is incomplete.
  - Effect-TS issues, PRs and docs, the Effect blog and web search.
  - Not searched: Discord, X, JSR and Reddit.
- **Effect-team evidence.**
  - [effect-smol is archived; v4 moved to Effect-TS/effect](https://github.com/Effect-TS/effect-smol)
  - [v4 guides list no Next.js guide](https://effect.website/docs/v4/guides)
  - [Effect UI announcement](https://effect.website/blog/effect-ui)
  - `@effect/rpc-nextjs` 0.25.25 is deprecated and needs effect ^2.
