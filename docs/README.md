# seam docs site

VitePress, separate from the library's own dependencies.

```sh
npm install --prefix docs   # once
npm run docs:dev            # live reload on localhost:5173
npm run docs:build          # static site in docs/.vitepress/dist
npm run docs:preview        # serve the build on localhost:4173
```

Restart `docs:preview` after a rebuild. It indexes the built files at startup, so new asset hashes 404 until then.

Code samples live in `snippets/` as real files. Pages include them with `<<< @/snippets/...`.
`npm run typecheck` compiles them against `src/`, and `npm test` runs the `*.test.ts` ones.
Keep sample lines at 80 columns or less, so they fit the page without scrolling.

`npm audit --prefix docs` flags Vite and esbuild dev-server advisories in VitePress 1.6.4.
They only apply while `docs:dev` runs. `docs:preview` and the built site don't run Vite.
VitePress 2 clears them. Review again on 2027-03-01, or when VitePress 2 is stable.
