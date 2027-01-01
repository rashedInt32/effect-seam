"use client"

import { TextField } from "@/components/TextField"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { type Job, kinds } from "@/lib/jobs/schema"
import { useActionForm } from "effect-seam/client"
import { saveJob } from "./actions"

// One form for a new job and for an old one. When something is wrong it keeps
// what was typed, and the message sits at its field.
export function JobForm({ job }: { readonly job?: Job }) {
  const form = useActionForm(saveJob)
  return (
    <form {...form.props}>
      <FieldGroup>
        {job !== undefined && <input type="hidden" name="id" value={job.id} />}
        <TextField label="Title" error={form.error("title")} {...form.field("title", job?.title)} />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Company" error={form.error("company")} {...form.field("company", job?.company)} />
          <TextField label="Place" error={form.error("location")} {...form.field("location", job?.location)} />
        </div>

        <Field data-invalid={form.error("kind") !== undefined}>
          <FieldLabel htmlFor="kind">Kind</FieldLabel>
          <Select items={kinds} {...form.field("kind", job?.kind ?? "full-time")}>
            <SelectTrigger id="kind" aria-invalid={form.error("kind") !== undefined} aria-describedby="kind-error">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(kinds).map(([kind, name]) => (
                <SelectItem key={kind} value={kind}>{name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldError id="kind-error">{form.error("kind")}</FieldError>
        </Field>

        <Field orientation="horizontal">
          <Checkbox id="remote" {...form.checkbox("remote", { checked: job?.remote ?? false })} />
          <FieldLabel htmlFor="remote">Can be done from anywhere</FieldLabel>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Salary from, in euros (optional)" inputMode="numeric" error={form.error("salaryMin")} {...form.field("salaryMin", job?.salaryMin ?? "")} />
          <TextField label="Salary to, in euros (optional)" inputMode="numeric" error={form.error("salaryMax")} {...form.field("salaryMax", job?.salaryMax ?? "")} />
        </div>
        <TextField
          label="What is it about?"
          help="Plain text, up to 4,000 characters."
          rows={8}
          error={form.error("description")}
          {...form.field("description", job?.description)}
        />

        <FieldError>{form.error("")}</FieldError>
        <Button type="submit" disabled={form.pending} className="self-start">
          {job === undefined ? "Post the job" : "Save"}
        </Button>
      </FieldGroup>
    </form>
  )
}
