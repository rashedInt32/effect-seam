/**
 * The shapes Next.js passes to each export seam builds. App, SeamTest and the
 * HttpApi mount share them, so a change lands in one place.
 */
import type { ReactNode } from "react"

export type NextPageProps = { readonly params: Promise<unknown>; readonly searchParams: Promise<unknown> }

/**
 * `generateMetadata` and image routes get params as a promise.
 * `generateStaticParams` gets the parent segment's params as a plain object.
 */
// biome-ignore lint/suspicious/noExplicitAny: these get per-route params from Next
export type NextFnProps = { readonly params: Promise<any> | Readonly<Record<string, any>>; readonly searchParams?: Promise<any> }

export type NextLayoutProps = {
  readonly params: Promise<unknown>
  readonly children: ReactNode
  readonly [slot: string]: unknown
}

/**
 * Next checks each route export's second argument against its own
 * `{ params: Promise<SegmentParams> }`, so this must not admit `undefined`
 * and must accept any segment shape. See SPEC D10.
 */
// biome-ignore lint/suspicious/noExplicitAny: mirrors Next's per-route params type
export type NextRouteContext = { readonly params: Promise<any> }

export type PageExport = (props: NextPageProps) => Promise<ReactNode>

export type LayoutExport = (props: NextLayoutProps) => Promise<ReactNode>

/** The export of a route that decodes `params`, so a call needs both arguments. */
export type ParamsRouteExport = (request: Request, context: NextRouteContext) => Promise<Response>

/**
 * The export of any other route. Next.js lets a handler leave out what it does
 * not use, and an app's tests then call `GET()`. Next's validator reads the
 * last overload, so that one stays as D10 needs it.
 */
export interface RouteExport {
  (request?: Request): Promise<Response>
  (request: Request, context: NextRouteContext): Promise<Response>
}

/** Stands in for the request when a route is called without one, which Next.js never does. */
export const noRequest = (): Request => new Request("http://localhost/")

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS"
