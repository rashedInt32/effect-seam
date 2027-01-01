import { Button } from "@/components/ui/button"
import Link from "next/link"

export default function NotFound() {
  return (
    <div className="flex flex-col items-start gap-4">
      <h1 className="text-xl font-medium">Nothing here</h1>
      <p className="text-muted-foreground">
        This job is gone, or it was never posted.
      </p>
      <Button nativeButton={false} render={<Link href="/" />}>See all jobs</Button>
    </div>
  )
}
