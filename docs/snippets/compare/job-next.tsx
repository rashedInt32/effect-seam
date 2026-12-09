// app/jobs/[id]/page.tsx: Next.js alone
import { notFound } from "next/navigation"

const jobsById = new Map([
  ["1", { title: "Resize image", status: "done" }],
])

export default async function JobPage(props: {
  params: Promise<{ id: string }>
}) {
  const { id } = await props.params
  const job = jobsById.get(id)
  // notFound() stops here and renders the 404 page.
  if (job === undefined) notFound()
  return <h1>{job.title} is {job.status}</h1>
}
