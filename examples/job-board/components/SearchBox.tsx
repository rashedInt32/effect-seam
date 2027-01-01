"use client"

import { Input } from "@/components/ui/input"
import { useEffect, useRef } from "react"

// The search is in the address, so Back changes it. The box follows, unless
// somebody is typing in it.
export function SearchBox({ q }: { readonly q: string }) {
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (box.current !== null && box.current !== document.activeElement) {
      box.current.value = q
    }
  }, [q])
  return (
    <Input
      ref={box}
      name="q"
      type="search"
      maxLength={100}
      aria-label="Search jobs"
      placeholder="Title, company or place"
      defaultValue={q}
    />
  )
}
