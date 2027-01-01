// A stand-in for shadcn's file, without its styles.
import type { ComponentProps } from "react"

export const Field = (
  { orientation, ...props }: ComponentProps<"div"> & {
    orientation?: "vertical" | "horizontal"
  },
) => <div data-orientation={orientation} {...props} />
export const FieldLabel = (props: ComponentProps<"label">) => (
  <label {...props} />
)
export const FieldError = ({ children, ...props }: ComponentProps<"div">) =>
  children ? <div role="alert" {...props}>{children}</div> : null
