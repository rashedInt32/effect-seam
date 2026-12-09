---
layout: home

hero:
  name: seam
  text: Effect v4 for the Next.js App Router
  tagline: Write pages, layouts, server actions and route handlers as Effect programs. seam runs them on one typed runtime.
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
    - theme: alt
      text: What is seam?
      link: /guide/what-is-seam
  image:
    src: /hero.svg
    alt: Two panels stitched together

features:
  - icon: 🧩
    title: One runtime, typed
    details: Build your layer once. seam owns the runtime, so a missing service is a compile error, not a runtime crash.
  - icon: 🛡️
    title: Input decoded at the edge
    details: Params, search params and action input go through your Schema. A bad URL is a 404. Bad form input comes back with field paths.
  - icon: 🧭
    title: Failures Next.js understands
    details: Redirects, 404s, typed action errors and 500s each land where Next.js expects them. Finalizers run first.
  - icon: 🔄
    title: Safe dev reloads
    details: Edit a service and the next request uses it. The old runtime drains, then disposes, so workers and pools never leak.
  - icon: 🍪
    title: Request without props
    details: Read headers and cookies in any handler. Cookie writes compile only where Next.js allows them.
  - icon: 🤖
    title: Ships an agent skill
    details: The package includes a skill that teaches coding agents to write seam code the right way.
---

## In one example

<<< @/snippets/pages/job-page.tsx

The page decodes its params. It finds the job through a service from your layer. A missing job renders `not-found.tsx`. You never call `runPromise`.
