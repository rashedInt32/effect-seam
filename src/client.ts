/**
 * Client entry. Safe to import from client components: no Next.js server or
 * Node.js imports.
 *
 * @example
 * "use client"
 * import { ActionResult, useActionForm } from "effect-seam/client"
 *
 * @since 0.1.0
 */
export * as ActionResult from "./ActionResult.ts"
export * as Form from "./Form.ts"
export * as Sse from "./Sse.ts"
export { type ActionForm, type CheckboxOptions, type CheckboxProps, type FieldName, type FieldProps, useActionForm } from "./useActionForm.ts"
