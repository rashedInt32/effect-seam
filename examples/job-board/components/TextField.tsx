import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import type { ComponentProps } from "react"

// A label, a field and its message, tied together, so a screen reader says all
// three. Spread `form.field("name")` on it, and pass `form.error("name")`.
export function TextField({ error, help, label, name, rows, ...props }: {
  readonly name: string
  readonly label: string
  readonly error: string | undefined
  readonly help?: string
  /** With rows it is a text area. */
  readonly rows?: number
} & Omit<ComponentProps<"input">, "name">) {
  const wrong = error !== undefined
  const shared = {
    id: name,
    name,
    "aria-describedby": wrong ? `${name}-error` : help && `${name}-help`,
  }
  const { defaultValue, "aria-invalid": invalid } = props
  return (
    <Field data-invalid={wrong}>
      <FieldLabel htmlFor={name}>{label}</FieldLabel>
      {rows === undefined
        ? <Input {...props} {...shared} />
        : <Textarea rows={rows} defaultValue={defaultValue} aria-invalid={invalid} {...shared} />}
      {help && <FieldDescription id={`${name}-help`}>{help}</FieldDescription>}
      <FieldError id={`${name}-error`}>{error}</FieldError>
    </Field>
  )
}
