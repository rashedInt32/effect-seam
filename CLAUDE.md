# seam

An Effect v4 adapter for the Next.js App Router. `SPEC.md` is the contract: decisions D1 to D51 and 56 success criteria. Read the decision that covers the code you touch before changing it. `README.md` is the user-facing story, and `skills/effect-seam/` is the agent skill that ships in the package.

## Checks

- `npm run typecheck` and `npm test` run in seconds. Run both after every change.
- `npm run test:e2e` takes about 10 minutes. It drives a real `next dev` (Turbopack and webpack) and a `next build` plus `next start` against `e2e/fixture`. Then it builds and serves `e2e/cache-components`, which sets `cacheComponents: true`. `node e2e/run.mjs cache-components` runs that part alone in about a minute. Then it runs `e2e/new-app`, set up as `create-next-app` sets up a new app, in production and in dev. Last, `e2e/forms` is driven in the installed Chrome, by `e2e/forms.mjs`. `node e2e/run.mjs forms` runs that part alone in about half a minute. Run it all after any change to `src/`.
  - Keep `e2e/new-app` free of anything a new user would not write.
  - `getting-started` copies the files that docs page includes into a new app, at the path in each file's first line, and uses the page. The files live in `docs/snippets/start/`, which has its own `tsconfig.json`.
- `npm run test:pack` takes about 3 minutes. It packs seam, installs it offline into a temp app outside the repo, then builds, serves and benchmarks it. If the offline install fails with `ERESOLVE` or `ENOTCACHED`, the npm cache is cold: run `npm run test:pack -- --online`.
- `npm run test:starter` takes about 75 seconds. It copies `examples/job-board`, the starter app, out of the repo, installs it with this repo's seam, and drives it in Chrome against a Postgres, also with `DEMO=1` and in `next dev`. It needs `STARTER_DATABASE`, an address it may make databases at. Run it after a change to `examples/` and before a release. `node e2e/starter.mjs --live <address>` checks the live demo as a guest.
  - It copies what git would commit, so nobody's local settings come along.
- `npm run verify` takes about 15 seconds. It model checks the files in `models/` with TLA-ts, which calls every action from every state it reaches and tests each exported invariant. It is not a type checker. `models/drain.tla.ts` covers `makeDrain` in `src/internal/drain.ts`, which imports nothing: the checker loads every import, and Effect's HTTP modules are too big for it. Run it after a change to `makeDrain`, and break the code once to see a new model fail.
  - It runs through `npx` at a pinned version, on purpose. Installed, `tla` brings TypeScript 6 under an alias, and npm points `node_modules/.bin/tsc` at that copy, so `npm run typecheck` stops using TypeScript 7.
- `test/docs.test.ts` compiles copies of README and skill snippets, and checks that every `App.x`, `Seam.x` or similar name in the README, the skill and the docs pages exists. When you change a copied snippet, change its copy there too.
- The docs site lives in `docs/`, a separate VitePress package. Its code samples are files in `docs/snippets/`. `npm run typecheck` compiles them and `npm test` runs their tests. Inline code blocks in pages are not checked, so keep them to a few lines. `docs/README.md` has the commands.
- CI, `.github/workflows/ci.yml`, runs all of the above and the docs build on each push to `main` and each pull request. Each e2e scenario gets its own runner, since they edit the same fixture. When you add a scenario to `e2e/run.mjs`, add it to the matrix. Actions are pinned by commit.

## Rules

- Use Effect v4 APIs only. Check them against `node_modules/effect/dist/*.d.ts`. Next.js 16 docs are in `node_modules/next/dist/docs/`.
- Local git only. Ask before pushing, publishing to npm, making the repo public, adding a runtime dependency, or changing the separate `next-effect` repo.
- Commit messages carry no Co-Authored-By or other Claude attribution.
- Write the README in the user's first-person voice. Port ideas from `@mcrovero/effect-nextjs` only with credit, and copy none of its code.
- The npm name is `effect-seam`. The `Symbol.for` keys in `src/internal/` and the service ids in `src/Request.ts` carry it too.

## Gotchas

- `src/` imports Next only in `src/internal/host.ts`, and only through `#next/navigation`, `#next/headers`, `#next/cache` and `#next/server`, which the `imports` map in `package.json` resolves. `test/host.test.ts` checks it.
  - Next's server bundles match `react-server` and get the bare specifier, which Next aliases per layer.
  - Node and vitest get the `.js` file.
  - A bare `next/navigation` import breaks vitest for users. A `.js` import breaks Turbopack route handlers.
- Route exports take a required context argument. Next's generated route types reject one that is optional or admits `undefined`.
- `e2e/fixture`, `e2e/cache-components`, `e2e/new-app` and `e2e/forms` compile seam from `../../src` through tsconfig `paths`, and share the repo's `node_modules`.
- The e2e harness edits `lib/version.ts`, `lib/api.ts` and `app/probe/page.tsx` in the fixture, then restores them. Edit fixture files only while no e2e run is going.
- `examples/job-board` uses the seam on npm, not `src/`. Move its version and its lock file with each release. Its sign-in tables are in `migrations/index.ts`, and `test:starter` fails when Better Auth wants others.
- Effect keeps redacted values once per loaded copy. In production a page and a route have a copy each, so a service can't open what an action hid. Open it in the action, as the starter does.
- `next dev` regenerates `AGENTS.md` in `e2e/fixture`, `e2e/new-app` and `e2e/forms`. They are committed on purpose.
- `src/useActionForm.ts` starts with `"use client"`, since server files import `effect-seam/client` for its `Form` schemas. Without it a webpack build of such a file fails on the hook's React imports. Turbopack lets it pass.
- Never call a form's `reset()`, in seam or in a sample. Base UI ignores it, then shows one value and sends another.
- The fixture's notes feature (`lib/notes.ts`, `app/notes/`, `app/api/notes/`) was written by a fresh agent from the skill alone, for criterion 22. Leave it as written.
