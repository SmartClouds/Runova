import { ACTIVITY_KINDS } from '@runova/core';
import { z } from 'zod';
import { optionsPatchSchema, teamSchema } from './store';

/**
 * What comes in from outside, checked once for the window (E149) and the phone (E169): ids, plain
 * data and the user's own words. It only lets through what a user does to a run. What agents do
 * comes from the driver alone.
 */

export const projectIdSchema = z.string().min(1).max(128);
export const runIdSchema = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);
export const taskIdSchema = z.string().regex(/^T\d{3,}$/);
const words = z.string().trim().min(1).max(20_000);
const note = z.string().trim().max(20_000);

export const startSchema = z
  .object({
    projectId: projectIdSchema,
    goal: note.nullish(),
    taskIds: z.array(taskIdSchema).max(200).nullish(),
    title: z.string().trim().max(200).nullish(),
    team: teamSchema,
    options: optionsPatchSchema.optional(),
    worktrees: z.boolean(),
  })
  .strict();

export const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('planApproved') }).strict(),
  z.object({ type: z.literal('planRejected'), note }).strict(),
  z
    .object({
      type: z.literal('userAnswered'),
      questionId: z.string().regex(/^Q\d{1,6}$/),
      text: words,
    })
    .strict(),
  z.object({ type: z.literal('userMessage'), text: words }).strict(),
  z.object({ type: z.literal('userRetried'), taskId: taskIdSchema, note }).strict(),
  z.object({ type: z.literal('userSkipped'), taskId: taskIdSchema }).strict(),
  z.object({ type: z.literal('optionsChanged'), patch: optionsPatchSchema }).strict(),
  z.object({ type: z.literal('pause') }).strict(),
  z.object({ type: z.literal('resume'), withoutTests: z.boolean().optional() }).strict(),
  z.object({ type: z.literal('stop') }).strict(),
  z.object({ type: z.literal('land') }).strict(),
]);

export const activitySchema = z
  .object({
    projectId: projectIdSchema.nullish(),
    runId: runIdSchema.nullish(),
    taskId: taskIdSchema.nullish(),
    actor: z.string().max(200).nullish(),
    kinds: z.array(z.enum(ACTIVITY_KINDS)).max(ACTIVITY_KINDS.length).optional(),
    text: z.string().max(500).nullish(),
    before: z.number().int().nonnegative().nullish(),
    limit: z.number().int().min(1).max(500).optional(),
  })
  .strict();

export const scopeSchema = z
  .object({ projectId: projectIdSchema.nullish(), runId: runIdSchema.nullish() })
  .strict();
