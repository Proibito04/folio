import { z } from 'zod'
import type { Annotation } from './annotations'

const id = z.string().min(1).max(100)
const offset = z.number().int().nonnegative()
export const anchorSchema = z
  .strictObject({
    location: z.discriminatedUnion('surface', [
      z.strictObject({ surface: z.enum(['source', 'pdf']), sourceId: id, page: z.number().int().positive() }),
      z.strictObject({ surface: z.literal('lesson'), partId: id, blockId: id }),
    ]),
    revision: id,
    start: offset,
    end: offset,
    quote: z.string().max(4000),
    prefix: z.string().max(32),
    suffix: z.string().max(32),
  })
  .refine((a) => a.end - a.start === a.quote.length)
export const annotationList: z.ZodType<Annotation[]> = z
  .array(
    z.strictObject({
      id,
      anchor: anchorSchema,
      label: z.string().max(500),
      colour: z.enum(['yellow', 'mint', 'blue', 'rose']),
      note: z.string().max(3000),
    }),
  )
  .refine((notes) => new Set(notes.map((n) => n.id)).size === notes.length)
