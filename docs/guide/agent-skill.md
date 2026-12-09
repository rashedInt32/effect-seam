# Coding agents

seam ships an agent skill inside the package, in `skills/effect-seam`. It teaches coding agents such as Claude Code to write seam code the way these docs describe.

## Why it exists

Agents know Next.js and they know Effect. They don't know seam. Without the skill, an agent tends to fall back to what it has seen most: a runtime on `globalThis`, `runPromise` in each handler, or a catch-all that swallows redirects.

The skill is short. It gives the agent the defaults on this site and points it at the right reference for each task.

## What it covers

| File | Covers |
| --- | --- |
| `SKILL.md` | setup, the entry point table, defaults, scope |
| `references/PAGES.md` | pages, layouts, params, metadata, static or dynamic |
| `references/ACTIONS.md` | actions, forms, `useActionState`, field errors |
| `references/ROUTES.md` | route handlers, bodies, streaming, `App.api` |
| `references/ERRORS.md` | navigation, the failure table, recovery |
| `references/RUNTIME.md` | lifecycle, dev reloads, build time, background work |
| `references/TESTING.md` | `Seam.testLayer` and what to test |

The agent reads `SKILL.md` first, then only the references its task needs.

## Install it

The skill comes with the package, so its version always matches your seam version. Link it into your project's skills folder:

```sh
mkdir -p .claude/skills
ln -s ../../node_modules/effect-seam/skills/effect-seam .claude/skills/effect-seam
```

Commit the link. Everyone on the team, and every agent, then gets the same skill.

Claude Code loads skills from `.claude/skills/` on its own. It uses this one when your code imports `effect-seam`, or when you ask it to wire Effect into a page, action or route.

::: tip Pair it with the effect skill
The effect-seam skill covers only the boundary with Next.js. For services, layers, schemas and streams, give the agent an Effect skill too.
:::

## How I tested it

I gave a fresh agent only the skill and asked it to add a notes feature to the test app: a page, a form action and a JSON route. All three typechecked and worked on the first try. Those files still run in the end-to-end tests, unedited.

## Ask for the right thing

The skill works best when the prompt names the outcome:

> Add a page at `/jobs/[id]` that shows one job with seam. A missing job is a 404.

> Add a server action that archives a job. It needs a session, and redirects to `/jobs` when done.
