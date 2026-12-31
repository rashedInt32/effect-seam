// lib/query-failed.ts: an error that wraps another keeps its words
import { Schema } from "effect"

export class QueryFailed extends Schema.TaggedError<QueryFailed>()(
  "QueryFailed",
  { cause: Schema.Defect() },
) {
  override get message() {
    return `Query failed: ${this.cause}`
  }
}
