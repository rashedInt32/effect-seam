"use client"

import { Input } from "@/components/ui/input"
import { useRouter, useSearchParams } from "next/navigation"
import { useEffect, useRef, useTransition } from "react"

// From this many letters on it searches while you type. Fewer show every job.
const ENOUGH = 3

/** Searches as you type. The search is in the address, so it can be shared. */
export function SearchBox() {
  const router = useRouter()
  const params = useSearchParams()
  const q = params.get("q") ?? ""
  const box = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [searching, startSearch] = useTransition()

  // Back and the links change the address too. The box follows, unless
  // somebody is typing in it.
  useEffect(() => {
    if (box.current !== null && box.current !== document.activeElement) {
      box.current.value = q
    }
  }, [q])
  useEffect(() => () => clearTimeout(timer.current), [])

  const search = (text: string) => {
    clearTimeout(timer.current)
    const wanted = text.trim()
    const next = new URLSearchParams(params)
    if (wanted === "") next.delete("q")
    else next.set("q", wanted)
    if (wanted === q) return
    startSearch(() => router.replace(next.size === 0 ? "/" : `/?${next}`, { scroll: false }))
  }

  return (
    // Enter searches at once, also for fewer letters. Without JavaScript the form does.
    <form
      action="/"
      role="search"
      className="relative"
      aria-busy={searching}
      onSubmit={(event) => {
        event.preventDefault()
        search(box.current?.value ?? "")
      }}
    >
      <Input
        ref={box}
        name="q"
        type="search"
        maxLength={100}
        autoComplete="off"
        aria-label="Search jobs"
        placeholder="Search by title, company or place"
        defaultValue={q}
        onChange={(event) => {
          const text = event.target.value
          clearTimeout(timer.current)
          // A short wait, so a fast typist asks once and not for each letter.
          timer.current = setTimeout(
            () => search(text.trim().length >= ENOUGH ? text : ""),
            200,
          )
        }}
      />
      {/* Only when it takes a moment, so a quick search doesn't flicker. */}
      {searching && (
        <span className="pointer-events-none absolute top-1/2 right-10 -translate-y-1/2 animate-in text-sm text-muted-foreground delay-200 fill-mode-backwards fade-in">
          Searching
        </span>
      )}
    </form>
  )
}
