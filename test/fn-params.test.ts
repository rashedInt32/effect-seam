// Audit B6: App.fn decodes params, for generateMetadata and image routes.
import { afterEach, describe, expect, expectTypeOf, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { Seam } from "../src/index.ts"
import { digestOf, inRequest, thrown } from "./helpers.ts"

afterEach(() => Runtime.resetAll())

const never = new Promise<never>(() => {})

describe("App.fn with options", () => {
  it("decodes params and passes the other arguments through", async () => {
    const App = Seam.make(Layer.empty)
    const generateMetadata = App.fn(
      { params: Schema.Struct({ id: Schema.Int }) },
      ({ params }, parent: string) => Effect.succeed({ title: `Job ${params.id + 1} under ${parent}` }),
    )
    const metadata = await inRequest({}, () => generateMetadata({ params: Promise.resolve({ id: "1" }), searchParams: never }, "root"))
    expect(metadata).toEqual({ title: "Job 2 under root" })
  })

  it("renders not-found for params that fail the schema", async () => {
    const App = Seam.make(Layer.empty)
    const generateMetadata = App.fn({ params: Schema.Struct({ id: Schema.Int }) }, () => Effect.succeed({}))
    const error = await thrown(() => inRequest({}, () => generateMetadata({ params: Promise.resolve({ id: "x" }) })))
    expect(digestOf(error)).toContain("404")
  })

  it("takes plain params, as Next.js passes generateStaticParams the parent's", async () => {
    const App = Seam.make(Layer.empty)
    const plain = App.fn(Effect.succeed({ title: "Jobs" }))
    expectTypeOf(plain).toEqualTypeOf<() => Promise<{ title: string }>>()
    expect(await plain()).toEqual({ title: "Jobs" })
    // A generic handler with options keeps its type parameter, as before 0.6.
    const first = App.fn({ params: Schema.Struct({ id: Schema.Int }) }, <T>(_props: unknown, items: ReadonlyArray<T>) => Effect.succeed(items[0]))
    expectTypeOf(await first({ params: { id: "1" } }, [1])).toEqualTypeOf<number | undefined>()
    // A handler typed any keeps its arguments, as before 0.6.
    const loose = App.fn(((a: number, b: number) => Effect.succeed(a + b)) as any)
    expect(await loose(1, 2)).toBe(3)
    const generateStaticParams = App.fn(
      { params: Schema.Struct({ category: Schema.String }) },
      ({ params }) => Effect.succeed([{ id: `${params.category}-1` }]),
    )
    expect(await inRequest({}, () => generateStaticParams({ params: { category: "jobs" } }))).toEqual([{ id: "jobs-1" }])
  })

  it("decodes searchParams only when declared", async () => {
    const App = Seam.make(Layer.empty)
    const withSearch = App.fn(
      { searchParams: Schema.Struct({ tab: Schema.String }) },
      ({ searchParams, params }) => Effect.succeed(`${searchParams.tab} ${String(params)}`),
    )
    expect(await inRequest({}, () => withSearch({ params: never, searchParams: Promise.resolve({ tab: "log" }) }))).toBe("log undefined")
  })

  it("fits the props Next.js passes to generateMetadata and image routes", () => {
    const App = Seam.make(Layer.empty)
    const image = App.fn({ params: Schema.Struct({ id: Schema.String }) }, ({ params }) => Effect.succeed(new Response(params.id)))
    type Props = Parameters<typeof image>[0]
    expectTypeOf<{ params: Promise<{ id: string }> }>().toExtend<Props>()
    expectTypeOf<{ params: Promise<{ id: string }>; searchParams: Promise<{ q: string }> }>().toExtend<Props>()
  })
})
