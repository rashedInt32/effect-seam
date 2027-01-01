"use client"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { type Job, kinds } from "@/lib/jobs/schema"
import { useActionForm } from "effect-seam/client"
import { saveJob } from "./actions"

// One form for a new job and for an old one. When something is wrong it keeps
// what was typed, and the message sits at its field.
export function JobForm({ job }: { readonly job?: Job }) {
  const form = useActionForm(saveJob)
  const wrong = (name: Parameters<typeof form.error>[0]) =>
    form.error(name) !== undefined
  return (
    <form {...form.props}>
      <FieldGroup>
        {job !== undefined && <input type="hidden" name="id" value={job.id} />}

        <Field data-invalid={wrong("title")}>
          <FieldLabel htmlFor="title">Title</FieldLabel>
          <Input id="title" {...form.field("title", job?.title)} />
          <FieldError>{form.error("title")}</FieldError>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={wrong("company")}>
            <FieldLabel htmlFor="company">Company</FieldLabel>
            <Input id="company" {...form.field("company", job?.company)} />
            <FieldError>{form.error("company")}</FieldError>
          </Field>
          <Field data-invalid={wrong("location")}>
            <FieldLabel htmlFor="location">Place</FieldLabel>
            <Input id="location" {...form.field("location", job?.location)} />
            <FieldError>{form.error("location")}</FieldError>
          </Field>
        </div>

        <Field data-invalid={wrong("kind")}>
          <FieldLabel htmlFor="kind">Kind</FieldLabel>
          <Select items={kinds} {...form.field("kind", job?.kind ?? "full-time")}>
            <SelectTrigger id="kind" aria-invalid={wrong("kind")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(kinds).map(([kind, name]) => (
                <SelectItem key={kind} value={kind}>{name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldError>{form.error("kind")}</FieldError>
        </Field>

        <Field orientation="horizontal">
          <Checkbox id="remote" {...form.checkbox("remote", { checked: job?.remote ?? false })} />
          <FieldLabel htmlFor="remote">Can be done from anywhere</FieldLabel>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={wrong("salaryMin")}>
            <FieldLabel htmlFor="salaryMin">Salary from</FieldLabel>
            <Input id="salaryMin" inputMode="numeric" {...form.field("salaryMin", job?.salaryMin ?? "")} />
            <FieldError>{form.error("salaryMin")}</FieldError>
          </Field>
          <Field data-invalid={wrong("salaryMax")}>
            <FieldLabel htmlFor="salaryMax">Salary to</FieldLabel>
            <Input id="salaryMax" inputMode="numeric" {...form.field("salaryMax", job?.salaryMax ?? "")} />
            <FieldError>{form.error("salaryMax")}</FieldError>
          </Field>
        </div>

        <Field data-invalid={wrong("description")}>
          <FieldLabel htmlFor="description">What is it about?</FieldLabel>
          <Textarea id="description" rows={8} {...form.field("description", job?.description)} />
          <FieldDescription>Plain text, up to 4,000 characters.</FieldDescription>
          <FieldError>{form.error("description")}</FieldError>
        </Field>

        <FieldError>{form.error("")}</FieldError>
        <Button type="submit" disabled={form.pending} className="self-start">
          {job === undefined ? "Post the job" : "Save"}
        </Button>
      </FieldGroup>
    </form>
  )
}
