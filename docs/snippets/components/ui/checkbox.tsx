// A stand-in for shadcn's file, without its styles.
import { Checkbox as Primitive } from "radix-ui"
import type { ComponentProps } from "react"

export const Checkbox = (props: ComponentProps<typeof Primitive.Root>) => (
  <Primitive.Root {...props} />
)
