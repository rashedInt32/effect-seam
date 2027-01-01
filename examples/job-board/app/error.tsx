"use client"

import { Button } from "@/components/ui/button"

// What people see when something breaks. In production the message is hidden,
// and the digest finds the real error in the server's log.
export default function ErrorPage({ error, retry }: {
  readonly error: Error & { readonly digest?: string }
  /** Asks the server again. */
  readonly retry: () => void
}) {
  return (
    <div className="flex flex-col items-start gap-4">
      <h1 className="text-xl font-medium">Something went wrong</h1>
      <p className="text-muted-foreground">
        It may be us, or your connection. Please try again in a moment.
        {error.digest !== undefined && ` Reference: ${error.digest}`}
      </p>
      <Button onClick={() => retry()}>Try again</Button>
    </div>
  )
}
