/**
 * Purpose: What a built-in background job is, for the scheduler.
 * Responsibilities: The JobDefinition contract, the JOBS injection token, and the schedules admins can choose.
 * Public APIs: JobDefinition, JobResult, JOBS, JOB_INTERVALS, JobInterval
 * Dependencies: none
 * Notes: Jobs are built in; admins only turn them on or off and pick how often they run. A job reports counts
 *        (e.g. { refreshed: 4, failed: 1 }) that the interface words per job, so results are translated.
 */

/** Counts describing what a run did. */
export type JobResult = Readonly<Record<string, number>>;

export interface JobDefinition {
  /** Stable id, e.g. "icons.refresh"; also the audit target. */
  readonly key: string;
  /** How often it runs until an admin changes it. */
  readonly defaultIntervalHours: JobInterval;
  /** Does the work. Throws only for a failure worth reporting; never stops Calomir. */
  run(): Promise<JobResult>;
}

/** The schedules admins can choose, in hours: hourly, every 6 hours, daily, weekly. */
export const JOB_INTERVALS = [1, 6, 24, 168] as const;
export type JobInterval = (typeof JOB_INTERVALS)[number];

export const JOBS = Symbol("Jobs");
