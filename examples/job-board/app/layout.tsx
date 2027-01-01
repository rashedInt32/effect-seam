import { Demo } from "@/lib/demo"
import { cn } from "@/lib/utils"
import { App, viewer } from "@/lib/app"
import { Button, buttonVariants } from "@/components/ui/button"
import { Effect } from "effect"
import type { Metadata } from "next"
import { Geist, Geist_Mono } from "next/font/google"
import Link from "next/link"
import { Suspense } from "react"
import { signOut } from "./(auth)/actions"
import "./globals.css"

const sans = Geist({ variable: "--font-sans", subsets: ["latin"] })
const mono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] })

export const generateMetadata = App.fn(Effect.gen(function*() {
  const metadata: Metadata = {
    title: { default: "Job board", template: "%s · Job board" },
    description: "A small job board, built with Next.js, Effect and seam.",
    // Strangers write in the demo, so search engines stay out of it.
    robots: (yield* Effect.orDie(Demo)) ? { index: false } : undefined,
  }
  return metadata
}))

// It reads the session, so it waits for a request while the rest is ready.
const Account = App.component(Effect.gen(function*() {
  // A header that can't tell who you are is no reason to lose the page.
  const user = yield* viewer().pipe(
    Effect.catchTag("DatabaseDown", () => Effect.succeed(undefined)),
  )
  return user === undefined
    ? (
      <Link href="/sign-in" className={cn(buttonVariants({ variant: "ghost" }))}>
        Sign in
      </Link>
    )
    : (
      <form action={signOut} className="flex items-center gap-2">
        <span className="max-w-24 truncate text-sm text-muted-foreground sm:max-w-48">{user.name}</span>
        <Button variant="ghost" type="submit">Sign out</Button>
      </form>
    )
}))

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} antialiased`}>
      <body className="mx-auto flex min-h-svh max-w-3xl flex-col gap-8 px-4 py-6 wrap-anywhere">
        <header className="flex items-center justify-between gap-4">
          <Link href="/" className="font-medium">Job board</Link>
          <nav className="flex items-center gap-2">
            <Suspense fallback={null}>
              <Account />
            </Suspense>
            <Link href="/jobs/new" className={cn(buttonVariants())}>Post a job</Link>
          </nav>
        </header>
        <main className="flex-1">{children}</main>
        <footer className="text-sm text-muted-foreground">
          Built with{" "}
          <a href="https://effect-seam.pages.dev" className="underline">seam</a>.
          The jobs are made up.
        </footer>
      </body>
    </html>
  )
}
