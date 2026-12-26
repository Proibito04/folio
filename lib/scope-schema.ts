import { z } from 'zod'
import type { ScopeState } from './scope'

const id = z.string().min(1).max(150)
const scope = z.strictObject({
  depth: z.enum(['concept', 'exam', 'advanced']),
  excluded: z.array(z.enum(['codes', 'lists', 'versions', 'verbatim', 'values'])).max(5),
  required: z.string().max(200),
})
const settings = z.strictObject({
  importance: z.record(id, z.number().int().min(1).max(10)).optional(),
  objectives: z.record(
    id,
    scope.extend({
      title: z.string().max(500),
      refs: z.array(z.object({ sourceId: id, page: z.number().int().positive() })),
      explicit: z.boolean(),
      flagged: z.array(id),
      retired: z.array(id),
    }),
  ),
  parts: z.record(id, scope),
  reports: z.array(
    z.strictObject({ exerciseId: id, objectiveId: id.optional(), note: z.string().min(1).max(400) }),
  ),
})

export const scopeState: z.ZodType<ScopeState> = settings.extend({
  version: z.literal(1),
  revisions: z.record(id, z.number().int().nonnegative()),
  undo: z.strictObject({ label: z.string().max(500), previous: settings, ids: z.array(id) }).optional(),
})
