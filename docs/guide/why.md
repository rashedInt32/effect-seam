# Why I built it

I write the server side of my Next.js apps with Effect. Every app grew the same hand wiring:

- a `ManagedRuntime` pinned on `globalThis`, typed `any`, so hot reload would not leak it,
- `runtime.runPromise` at the top of every handler,
- request bodies cast to a type instead of decoded,
- a broad catch that quietly swallowed `redirect()`.

I wanted to write that wiring once, so I wrote seam.

## Before

This is the job queue from my `next-effect` app. The runtime lived on `globalThis`:

```ts
// lib/runtime.ts
const g = globalThis as unknown as {
  __jobRuntime?: ManagedRuntime.ManagedRuntime<any, any>
}
export const runtime = (g.__jobRuntime ??= ManagedRuntime.make(AppLayer))
```

Each route ran its own program on it and trusted the body:

```ts
// app/api/jobs/route.ts
export async function POST(req: NextRequest) {
  const body = await req.json()
  const program = Effect.gen(function*() {
    const jobPubSub = yield* JobPubSub
    const jobQueue = yield* JobQueue
    const job = new Job({
      id: crypto.randomUUID(),
      type: body.type as Type,
      status: "queued",
      createdAt: new Date(),
    })
    yield* jobPubSub.publish(job)
    yield* jobQueue.offer(job)
    return job
  })
  const job = await runtime.runPromise(program)
  return NextResponse.json(job)
}
```

## After

`lib/app.ts` is one `Seam.make` call. The route decodes the body and gives each failure a status:

<<< @/snippets/routes/jobs-route.ts

## What changed

- The runtime has real types. A service missing from the layer is a compile error.
- Editing a service in `next dev` takes effect on the next request. The old runtime and its worker dispose once idle.
- An unknown job type is a 400, not a job with a bad type.
- A full queue is a 503 with a typed body, not unbounded growth.

## Credits

[`@mcrovero/effect-nextjs`](https://github.com/mcrovero/effect-nextjs) showed what an Effect adapter for Next.js can look like on Effect 3. seam is a separate design for Effect 4 and shares no code with it.

## Other options

Two other libraries bring Effect 4 to Next.js, each with its own focus:

- [`@prb/effect-next`](https://github.com/PaulRBerg/prb-effect/tree/main/next) wraps route handlers and server actions, and adds middleware, caching helpers and client hooks.
- [`rpc-effect`](https://github.com/rpc-effect/rpc-effect) gives you tRPC-style calls on Effect RPC, with TanStack Query.
