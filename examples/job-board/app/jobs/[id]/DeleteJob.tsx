"use client"

import { Button } from "@/components/ui/button"
import { removeJob } from "../actions"

// It can't be undone, so it asks first.
export function DeleteJob({ id, title }: {
  readonly id: string
  readonly title: string
}) {
  return (
    <form
      action={removeJob}
      onSubmit={(event) => {
        if (!confirm(`Delete "${title}"? You can't get it back.`)) {
          event.preventDefault()
        }
      }}
    >
      <input type="hidden" name="id" value={id} />
      <Button variant="destructive" type="submit">Delete</Button>
    </form>
  )
}
