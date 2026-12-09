// app/jobs/[id]/page.tsx
import { cookies } from "next/headers"
import { notFound, redirect } from "next/navigation"
import { findJob, userForToken } from "@/lib/db"

export default async function JobPage(props: {
  params: Promise<{ id: string }>
}) {
  const { id } = await props.params
  const token = (await cookies()).get("session")?.value
  const user = await userForToken(token)
  if (user === undefined) redirect("/login")
  const job = await findJob(id)
  if (job === undefined) notFound()
  return <h1>{job.type} is {job.status}</h1>
}
