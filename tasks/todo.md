# Todo: seam V1

- [x] T1 Scaffold: package.json, tsconfig, vitest, git init, first commit.
  - Verify: `npm run typecheck` and `npm test` pass on an empty suite.
- [x] T2 Nav + Exit mapping: Navigation error, Next calls, unstable_rethrow safety net, failure squashing.
  - Verify: unit tests for every D7 row and every spike navigation case.
- [x] T3 Runtime slot: per-key global slot, dev latest-wins with drain, prod first-wins, lazy build.
  - Verify: unit tests for dispose order, drain and production pinning.
- [x] T4 RequestContext: lazy headers and cookies through a snapshot, CookieWriter, testLayer.
  - Verify: unit tests with mocked next/headers. A type test shows setCookie needs CookieWriter.
- [x] T5 Page, layout, fn, run, plus the e2e fixture and harness.
  - Verify: e2e criteria 1–8, 13, 14.
- [x] T6 Action: call shapes, FormData decoding, InvalidInput, declared error encoding.
  - Verify: unit tests plus e2e criteria 10–12 and 15.
- [x] T7 Route: single handler, abort signal, 500 mapping.
  - Verify: e2e criteria 9 and 16.
- [x] T8 Api: HttpApi mount on the runtime context.
  - Verify: e2e criterion 17.
- [x] T9 Port the next-effect job pipeline into the fixture.
  - Verify: criterion 21.
- [x] T10 Pack smoke test and per-call overhead benchmark.
  - Verify: criteria 18 and 20.
- [x] T11 README in the first person, plus the agent skill and its symlink.
  - Verify: criterion 22 with a fresh agent.
- [x] T12 Independent review, fixes, final full run, memory note.

# Todo: V1.1, the 2026-12-09 audit

Each bug gets a failing test first. typecheck and test run after every change. e2e runs at the end of each phase.

## Phase A: bugs
- [x] A1 Bad action input: decode with errors "first", rerun "all" only for small input. Build codecs once per action.
- [x] A2 App.api: a routes layer that fails to build is evicted and rebuilt on the next request.
- [x] A3 Dev: HEAD and aborted requests release the body hold.
- [x] A4 App.api: provideMerge, so the app tracer and logger see the HTTP span and access log.
- [x] A5 A single value decodes into an array field, in forms and search params.
- [x] A6 Dev API retirement keys on the route's static prefix, not the full path.
- [x] A7 Dev: log the schema issue before a params or searchParams 404.
- [x] A8 Layouts pass parallel-route slots, typed through a `slots` option.
- [x] A9 Pages and layouts await params only when a params schema is declared.

## Phase B: features
- [x] B1 App.route decodes searchParams and body, with a 400 InvalidInput and a body size cap.
- [x] B2 A span and log annotations per entry point, traceparent for routes and actions, ErrorReporter and logError for failures.
- [x] B3 effect-seam/testing: SeamTest.page, action and route with a fake request.
- [x] B4 Form.Checkbox and Form.Optional. An untouched file input counts as absent.
- [x] B5 App.component for async server components.
- [x] B6 App.fn with a params schema, for metadata and image routes.
- [x] B7 Typed cache helpers: updateTag and refresh in actions only, revalidatePath and revalidateTag in actions and routes.
- [x] B8 Seam.after: runs an Effect after the response on the caller's services, held across dev reloads.
- [x] B9 Seam.sse and Sse.listen/decoder with one schema. HttpApiClient works as is, so the docs split the definition instead of adding a wrapper.
- [x] B10 Seam.cached on React cache, Seam.connection, and the opt-in Seam.prerenderClock. A cacheComponents build confirmed the clock fix.

## Phase C: type and DX polish
- [x] C1 Undeclared action errors must be listed or hidden with Effect.orDie.
- [x] C2 Requirement and error mistakes end in one line that names them, such as "seam: the app layer does not provide".
- [x] C3 Dev: action returning a class instance throws a clear error. A plain form action that drops a Failure warns.
- [x] C4 A key hint on "Service not found" defects.
- [x] C5 Typed fieldErrors keys. ActionResult.Of splits into ResultOf and StateOf.

## Phase D: docs
- [x] D1 Warn that request batching mixes callers' contexts.
- [x] D2 Correct SPEC's note that Atom hydration can be thin.

# Todo: V1.2, the 2026-12-09 code review

Three independent reviews: modularity, simplification, quality. Each bug gets a failing test first. typecheck and test run after every change. e2e runs at the end of each batch.

## Batch 1: bugs
- [x] B1 Seam.cached: a function that throws before returning its Effect hangs later callers.
- [x] B2a Route body with no Content-Type answers 415 instead of parsing as JSON.
- [x] B2b Route form bodies from another site answer 403: Origin must match Host, as Next checks for actions.
- [x] B3 Dev check: a declared action error with a Defect, Unknown or Any field. Docs say every declared field reaches the client.
- [x] B4 A navigation no longer hides another defect in the same cause.
- [x] B5 maxBodySize must be a finite number of zero or more.
- [x] B6 FormData is checked with instanceof, so a fake one is plain input.
- [x] B7 Dev: a reload closes held event streams, so EventSource reconnects to the new runtime.
- [x] B8 fieldErrors survives fields named like Object.prototype keys.
- [x] B9 App.api is observed: handler defects reach ErrorReporter.
- [x] B10 A declared action error that fails to encode is reported (fixed by R2).

## Batch 1: refactors
- [x] R4 Effect v4 built-ins: Service.use, Effect.failSync, Cause.findError, Effect.ignoreCause, Promise.finally.
- [x] R6 Dead code: Runtime.currentSlot, the unused ER parameter. ActionResult.success and failure are public.
- [x] R5 Named service sets per scope, shared Next export types, no Request and Cache type cycle.
- [x] R1 Input decoding moves to internal/decode.ts.
- [x] R2 Action failures become results inside the program.
- [x] R3 One runner for page, layout, component, fn and run. One D11 helper. One options-or-handler split.

## Batch 2: refactors
- [x] R7 One drain primitive for slots and API mounts. Slot is opaque outside runtime.ts.
- [x] R8 One Host module is the only importer of #next/*.

# Todo: V1.3, ideas from the other Effect 4 adapters

Spec: SPEC D23 to D25 and criteria 23 to 26. Each item: tests first, then code, docs, a checkbox and a commit. e2e runs after each batch that touches `src/`.

## Batch 1
- [x] N1 Cold-start isolation: 50 concurrent first requests to a page and a route each read their own header (criterion 23).
- [x] N2 `App.dispose()`: drains, runs finalizers, refuses later calls. Docs for `NEXT_MANUAL_SIG_HANDLE` (D24, criterion 25).
- [x] N3 `Seam.cacheControl` (D25, criterion 26).

## Batch 2
- [x] N4 `App.with` guards: types, runners, abuse-case tests (D23, criterion 24).
- [x] N5 Docs and skill: auth moves to guarded apps. The layout example stops being the guard.
- [x] N6 Fresh-context review of the V1.3 diff, then e2e and pack. Fixed, test first:
  - Production never held response bodies, so `App.dispose` neither waited for a stream nor ended an `Seam.sse` one, under `next start`. Bodies are held in production now, at about 0.01 ms per request. New e2e check [25] proves an open stream ends cleanly before exit.
  - An event stream returned after dispose or a reload started never closed. It now ends at once.
  - A guard failure that gets past the types becomes a defect, never an action `Failure`.
  - `GuardedApp` has no `dispose`.
  - `cacheControl` caps ages at 2^31 seconds, and throws seam's own error for a bare number or an unparsable age.
  - The guard route-defect test now asserts that the handler never ran.
  - Deferred: dispose has no deadline, which the docs now say. In dev, dispose waits only for the current slot, not for one an earlier reload left draining.
