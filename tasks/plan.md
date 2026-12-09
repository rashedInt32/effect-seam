# Plan: seam V1

Approved 2026-12-09 under the owner's delegation. Source: [SPEC.md](../SPEC.md).

## Order and why

The runtime slot and the exit mapping are the core: every wrapper sits on them,
so they come first and get the deepest unit tests. Pages are the thinnest real
slice through Next, so the e2e fixture and harness are born with them. Actions,
routes and the API mount each add one wrapper on the same core. Packaging,
docs and the agent skill come last, when the API has stopped moving.

```
T1 scaffold
 └─ T2 Nav + Exit mapping ──┐
 └─ T3 Runtime slot ────────┤
 └─ T4 RequestContext ──────┼─ T5 Page/layout/fn/run + e2e fixture
                            │     └─ T6 Action ─┐
                            │     └─ T7 Route ──┼─ T8 Api
                            │                   └─ T9 Port job pipeline
                            └──────────────────── T10 Pack smoke + perf
                                                   └─ T11 README + agent skill
                                                       └─ T12 review + fixes
```

T2, T3 and T4 are independent and could run in parallel. They are small, so I
build them in sequence to keep one consistent style.

## Checkpoints

- After T5: the e2e harness must reproduce the spike results through seam's
  own API. If it does not, stop and fix the runtime before adding wrappers.
- After T8: every e2e Success Criterion except packaging is green.
- After T11: a fresh agent uses only the skill to write a page, an action and a
  route in the fixture.

## Risks and mitigations

- Cross-copy class identity (D6): error matching and encoding never use
  `instanceof`. A unit test encodes an error built from a different class copy.
- `forbidden()` and `unauthorized()` need `experimental.authInterrupts` in
  Next 16. The fixture enables it. The README and skill say so.
- `App.api` wiring is the least known part. It goes last and can slip to 1.1.
