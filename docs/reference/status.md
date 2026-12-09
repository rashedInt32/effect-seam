# Status and support

## Version

seam 0.1. I haven't published it to npm yet.

## Tested with

- Next.js 16.5.1, App Router, Node.js runtime
- React 19.3.1
- Effect 4.2.1
- TypeScript 7.0.2
- Turbopack and webpack, in `next dev` and in `next build` plus `next start`

## How it is tested

- **Unit tests** cover each failure mapping, the runtime lifecycle, request reads and writes, and these docs' own samples.
- **End-to-end tests** drive a real app through `next dev` with Turbopack and with webpack, and through `next build` plus `next start`. They cover every entry point, dev reloads, draining, streaming and the job queue.
- **A pack test** installs the packed tarball into a clean app outside the repo, builds it, serves it and measures the overhead.

Every code sample on this site compiles against the real API. The test samples run.

## Not covered yet

These are untested in 0.1:

- the Pages Router
- the edge runtime
- Cache Components (`cacheComponents: true`) beyond a build check: `Seam.prerenderClock` and `Seam.connection` build, but the test suite doesn't run in that mode
- OpenTelemetry wiring
- caching wrappers

## License

MIT.
