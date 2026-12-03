/**
 * Purpose: MikroORM entity for the built-in background jobs' schedule and last run.
 * Responsibilities: Define calomir_job, one row per job key.
 * Public APIs: Job, JobSchema, JobStatus
 * Dependencies: @mikro-orm/core defineEntity
 * Notes: The lease (leaseUntil, leaseOwner) is how one instance among several sharing the database claims a run:
 *        a single conditional UPDATE, so only one wins. lastResult holds counts the interface words per job.
 */
import { defineEntity, p } from "@mikro-orm/core";

export type JobStatus = "ok" | "failed";

export const JobSchema = defineEntity({
  name: "Job",
  tableName: "calomir_job",
  properties: {
    key: p.string().length(64).primary(),
    enabled: p.boolean().default(true),
    intervalHours: p.integer(),
    nextRunAt: p.datetime(),
    leaseUntil: p.datetime().nullable(),
    leaseOwner: p.string().length(64).nullable(),
    lastStartedAt: p.datetime().nullable(),
    lastFinishedAt: p.datetime().nullable(),
    lastStatus: p.string().length(16).$type<JobStatus>().nullable(),
    /** A short, safe description of why the last run failed (never secrets). */
    lastError: p.string().length(500).nullable(),
    lastResult: p.json<Record<string, number>>().nullable(),
    updatedAt: p.datetime().onCreate(() => new Date()).onUpdate(() => new Date()),
  },
});

export class Job extends JobSchema.class {}
JobSchema.setClass(Job);
