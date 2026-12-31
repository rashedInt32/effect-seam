import { Effect, Schema } from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"
import { App } from "@/lib/app"

const Query = Schema.Struct({ by: Schema.Literals(["fetch", "client"]) })
const next = { revalidate: 600 }

// [31] The same cached request, made with fetch and with Effect's HttpClient.
export const GET = App.route({ searchParams: Query }, (_request, { searchParams: { by } }) => {
  const url = `${process.env.SEAM_E2E_UPSTREAM}/${by}`
  const body = by === "fetch"
    ? Effect.promise(() => fetch(url, { next }).then((response) => response.text()))
    : HttpClient.get(url).pipe(
      Effect.flatMap((response) => response.text),
      Effect.provideService(FetchHttpClient.RequestInit, { next }),
      Effect.provide(FetchHttpClient.layer),
    )
  return Effect.map(body, (text) => new Response(text))
})
