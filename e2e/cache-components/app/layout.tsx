import { Suspense } from "react"

// The boundary lets a page that reads searchParams render per request.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Suspense fallback={<p>Loading</p>}>{children}</Suspense>
      </body>
    </html>
  )
}
