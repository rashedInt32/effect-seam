// app/jobs/error.tsx
"use client"

// Next.js renders this when the page fails. In production the
// message is generic, and digest matches the error in the server log.
export default function JobsError({ error }: {
  error: Error & { digest?: string }
}) {
  return <p>Couldn't load jobs. Ref: {error.digest}</p>
}
