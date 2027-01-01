import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import Link from "next/link"

export default function NotFound() {
  return (
    <div className="flex flex-col items-start gap-4">
      <h1 className="text-xl font-medium">Nothing here</h1>
      <p className="text-muted-foreground">
        What you are looking for is gone, or it was never here.
      </p>
      <Link href="/" className={cn(buttonVariants())}>See all jobs</Link>
    </div>
  )
}
