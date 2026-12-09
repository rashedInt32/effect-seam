/** Client-safe. The `data` of one event: the value's JSON encoding, as text. */
import { Schema } from "effect"

export const dataCodec = <S extends Schema.Constraint>(schema: S) => Schema.fromJsonString(Schema.toCodecJson(schema))
