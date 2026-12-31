import { Effect, Schema } from "effect"

const Order = Schema.Struct({ id: Schema.Int, total: Schema.Number })

/** An error that wraps another and keeps its words, as the docs show. */
export class QueryFailed extends Schema.TaggedError<QueryFailed>()("QueryFailed", { cause: Schema.Defect() }) {
  override get message() {
    return `Query failed: ${this.cause}`
  }
}

/** A stored row that no longer fits its schema. */
export const oldOrder = Schema.decodeUnknownEffect(Order)({ id: 1, total: "twelve" })

export const lostOrder = Effect.fail(new QueryFailed({ cause: new Error("connect ECONNREFUSED") }))
