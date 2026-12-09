# Grill log: seam V1

Date: 2026-12-09. The owner asked me to run the grill and approve the answers
myself. Each question carries my recommendation and the decision taken. Facts
were checked in Effect 4.2.1, Next 16.5.1 and the spike before deciding.

## Facts gathered for this session

- `Schema.fromFormData(Schema.toCodecStringTree(schema))` decodes a `FormData`
  into typed values, including string to number. Stable since 4.0.0.
- `SchemaIssue.makeFormatterStandardSchemaV1()` formats a decode issue as
  Standard Schema `{ issues: [{ path, message }] }`.
- `ManagedRuntime` exposes `context()`, `contextEffect` and `memoMap`.
- `HttpRouter.toWebHandler(layer, { memoMap })` returns `{ handler, ready, dispose }`.
  `Layer.succeedContext(context)` exists.
- AsyncLocalStorage through Effect fibers, 50 concurrent fake requests each
  (`harness/als-check.mjs`): reading the store inside a fiber was correct in
  all cases, including a fiber woken by another request's `Deferred.succeed`.
  `AsyncLocalStorage.snapshot()` taken at entry was also correct.
- Effect's own docs warn that fibers capture the async context of whatever
  starts them. A layer built lazily on the first request gives its background
  fibers that request's context.
- Node here is 26.7.0. Next 16.5.1 needs Node 20.9 or newer.

## Round 1: root decisions

**Q1. V1 scope.** Keep all six parts: runtime, navigation, pages and layouts,
actions, request context, route handlers plus HttpApi mount? Build order is
runtime, navigation, page, action, request context, route, api. `App.api` goes
last and may slip to 1.1 if it needs a second copy of the app layer.
Decision: yes.

**Q2. Entry points.** Ship `seam` for server code and `seam/client` for
client-safe helpers and types? A client component must never pull in
`next/headers`.
Decision: yes.

**Q3. Public surface.** Two modules only. `Seam` holds `make`, the request
helpers and the test layer. `Nav` holds navigation. `Seam.make(layer)` returns
an `App` with `page`, `layout`, `action`, `route`, `api`, `run` and `fn`.
`ActionResult` helpers live in `seam/client` and are re-exported from `seam`.
Decision: yes. One import line covers most files:
`import { Nav, Seam } from "seam"`.

**Q4. Request context.** Read `headers()` and `cookies()` lazily, on first use,
through an `AsyncLocalStorage.snapshot()` taken when the call starts? Reading
eagerly would make every seam page dynamic. The snapshot keeps reads on the
right request even if a fiber resumes from another request's work.
Decision: yes.

**Q5. Handler shape.** Accept a plain Effect or a function returning an Effect,
so `Effect.fn("Name")(function*(props) {...})` works directly?
Decision: yes.

**Q6. Unhandled failures.**
- Pages and layouts throw the original error, so `error.tsx` handles it and
  production shows only a digest.
- Actions rethrow undeclared errors, so Next keeps hiding them.
- Route handlers return a plain 500 and log the cause.

Decision: yes. This matches Next's own model, so nothing surprises a Next user.

**Q7. Package manager.** npm, so the safe-chain age guard stays on. bun would
skip it.
Decision: npm.

**Q8. Repo.** Local git, one commit per task, no push, no publish until the owner says so.
Decision: yes.

**Q9. Porting next-effect.** Leave the owner's next-effect untouched. Port its
job pipeline into seam's own e2e fixture instead, then diff the two in the README.
Decision: yes.

**Q10. Test levels.**
- Unit tests use `@effect/vitest`.
- E2E tests use a Next fixture app that shares the repo's `node_modules`, so
  there is one copy of `next` and one async context.
- A final smoke test installs the packed tarball into a clean app.

Decision: yes.

**Q11. Name.** Keep the name in few places: `package.json`, README, skill and
fixture imports. A rename is then a find and replace. Working package name is
`@rashed.parvez/seam`.
Decision: yes. The user later picked `effect-seam`.

**Q12. Runtime floor.** Use `engines.node >=20.9`, the same as Next 16.
`AsyncLocalStorage.snapshot` exists there.
Decision: yes.

## Round 2: decisions unblocked by round 1

**Q13. Action call shapes.** One exported action supports three call shapes:
- `action(input)` from client code.
- `<form action={action}>`, which passes a `FormData`.
- `useActionState(action, initial)`, which passes the previous state and a
  `FormData`.

seam detects the shape at runtime, and the types are overloads. Properties on
the function would not survive the client boundary, so no `.state` variant.
Decision: yes.

**Q14. FormData decoding.** Decode with
`Schema.fromFormData(Schema.toCodecStringTree(input))`. Plain object input
decodes with the input schema itself.
Decision: yes.

**Q15. Invalid input.** A decode failure returns the built-in failure
`{ _tag: "InvalidInput", issues: [{ path: (string | number)[], message }] }`.
It is built from the Standard Schema formatter. `seam/client` adds
`fieldErrors(result)`, which returns `Record<string, string[]>` keyed by
dotted path, ready for form fields.
Decision: yes.

**Q16. Bad params.** A route param or search param that fails its schema calls
`notFound()`. Search params that can be missing should use optional fields or
defaults in the schema.
Decision: yes.

**Q17. Action output.** The success value passes through React's own
serialization by default. An optional `output` schema encodes it first, for
example `Date` to string.
Decision: yes.

**Q18. Cookie writes.** `Seam.setCookie` and `Seam.deleteCookie` require a
`CookieWriter` service. Only actions and route handlers provide it, so a page
that sets a cookie fails to typecheck.
Decision: yes.

**Q19. Route handler.** Use the shape
`App.route({ params? }, (request, { params }) => Effect<Response>)`. The
request's abort signal interrupts the fiber.
Decision: yes.

**Q20. HttpApi mount.** `App.api(apiLayer)` builds
`HttpRouter.toWebHandler(Layer.provide(apiLayer, Layer.succeedContext(ctx)))`
from the current runtime's context. It rebuilds when the runtime is replaced
and is disposed with it. The app layer is never built twice.
Decision: yes.

**Q21. Navigation catch helper.** Ship no helper in V1. The skill and README
teach `catchTag`. A blanket `Effect.catch` shows `Navigation` leaving the
error type, so it is visible.
Decision: yes. Revisit if it bites in real use.

**Q22. Escape hatches.**
- `App.run(effect)` returns a Promise with the same exit handling as a page.
- `App.fn(handler)` wraps any async export, such as `generateMetadata` or
  `generateStaticParams`.

These cover the deferred wrappers without new API.
Decision: yes.

**Q23. Test helper.** `Seam.testLayer({ headers, cookies })` provides the
request services from plain values and records cookie writes. Users can then
unit test handlers without Next.
Decision: yes.

**Q24. Background fibers and the first request's context.** Test it in e2e.
A layer forks a fiber that calls `fetch` after the first request has finished,
and the server log must stay clean. If it breaks, add `App.warmup()` for
`instrumentation.ts`, which runs at server start outside any request.
Decision: test first, add warmup only on evidence.

## Round 3: details unblocked by round 2

**Q25. Slot key.** `Seam.make(layer, { key })` with default `"app"`. Two apps
in one process must pass different keys. The README says so.
Decision: yes.

**Q26. Declared error encoding.** Encode with `Schema.encodeUnknownEffect` over
the union of the declared error schemas. A unit test proves that a
`Schema.TaggedError` encodes to a plain tagged object.
Decision: yes.

**Q27. Rethrown failure shape.** Rethrow the original object when the failure
is an `Error`. Otherwise throw an `Error` with the value as `cause`. Next's
navigation digests survive because the original object is kept.
Decision: yes.

**Q28. Extra layer builds in dev.** Measure in e2e how many layer builds a
page-only edit causes. This is for information only and does not block V1.
Decision: yes.

**Q29. Agent skill.** The skill lives in the repo at `skills/seam/`. It has
`SKILL.md` plus references, shaped like the `effect` skill, and is symlinked
into `~/.claude/skills/seam` so agents load it.
Decision: yes.

## Frontier

Empty. Every branch above has a decision. SPEC.md V1 is updated to match.
