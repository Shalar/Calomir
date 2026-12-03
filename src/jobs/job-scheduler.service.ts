/**
 * Purpose: Runs the built-in background jobs on their schedules, one instance at a time.
 * Responsibilities: Make sure each job has its row; check every minute for jobs that are due; claim a run with a
 *                   lease so instances sharing a database never run a job twice at once; record how each run went
 *                   (and audit it); change a job's schedule or turn it off; start a run on request.
 * Public APIs: JobScheduler, JobView, JOB_TICK_MS
 * Dependencies: @nestjs/common, node:crypto, ../db, ../audit/audit-log, ../errors/app-errors, ./job-definition
 * Notes: A failed run is recorded and logged, never thrown out of the ticker. A lease left by an instance that
 *        stopped mid-run expires after LEASE_MS, and the job can run again. New jobs first run one interval after
 *        they appear, not at startup.
 */
import { randomUUID } from "node:crypto";
import { UniqueConstraintViolationException } from "@mikro-orm/core";
import { Inject, Injectable, Logger, Optional, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { AuditLog, type AuditEntry } from "../audit/audit-log.js";
import { DatabaseHandle } from "../db/database-handle.js";
import { Job } from "../db/entities/index.js";
import type { JobStatus } from "../db/entities/job.entity.js";
import { AppError, ConflictError, NotFoundError } from "../errors/app-errors.js";
import { JOBS, type JobDefinition, type JobInterval, type JobResult } from "./job-definition.js";

/** How often the scheduler looks for due jobs (overridable for tests). */
export const JOB_TICK_MS = Symbol("JobTickMs");

const HOUR_MS = 3_600_000;
/** How long a claimed run may take before another instance may assume it died. */
const LEASE_MS = 30 * 60_000;

export interface JobView {
  readonly key: string;
  readonly enabled: boolean;
  readonly intervalHours: number;
  readonly nextRunAt: string | null;
  readonly running: boolean;
  readonly lastStartedAt: string | null;
  readonly lastFinishedAt: string | null;
  readonly lastStatus: JobStatus | null;
  readonly lastError: string | null;
  readonly lastResult: JobResult | null;
}

type Actor = AuditEntry["actor"];

const SCHEDULER: Actor = { kind: "system", label: "scheduler" };

@Injectable()
export class JobScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(JobScheduler.name);
  /** Identifies this process's leases. */
  private readonly instance = randomUUID();
  private timer: NodeJS.Timeout | undefined;
  private ticking = false;

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(AuditLog) private readonly audit: AuditLog,
    @Inject(JOBS) private readonly jobs: readonly JobDefinition[],
    @Optional() @Inject(JOB_TICK_MS) private readonly tickMs: number | undefined,
  ) {}

  public async onModuleInit(): Promise<void> {
    await this.ensureRows();
    this.timer = setInterval(() => { void this.tick(); }, this.tickMs ?? 60_000);
    this.timer.unref();
  }

  public onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  public async list(): Promise<JobView[]> {
    const rows = new Map((await this.database.fork().find(Job, {})).map((row) => [row.key, row]));
    const now = Date.now();
    return this.jobs.flatMap((job) => {
      const row = rows.get(job.key);
      return row === undefined ? [] : [JobScheduler.view(row, now)];
    });
  }

  /** Turns a job on or off, or changes how often it runs. The next run moves to match. */
  public async update(key: string, changes: { readonly enabled?: boolean | undefined; readonly intervalHours?: JobInterval | undefined }): Promise<JobView> {
    const em = this.database.fork();
    const row = await em.findOne(Job, { key: this.definition(key).key });
    if (row === null) {
      throw new NotFoundError("Job not found.");
    }
    const intervalHours = changes.intervalHours ?? row.intervalHours;
    const enabled = changes.enabled ?? row.enabled;
    // One interval after the last run, but never in the past (a long-overdue job runs at the next check).
    const base = row.lastFinishedAt?.getTime() ?? Date.now();
    const nextRunAt = new Date(Math.max(Date.now(), base + intervalHours * HOUR_MS));
    await em.nativeUpdate(Job, { key }, { enabled, intervalHours, nextRunAt, updatedAt: new Date() });
    const updated = await em.findOneOrFail(Job, { key }, { refresh: true });
    return JobScheduler.view(updated, Date.now());
  }

  /**
   * Starts a run now, whatever the schedule. Returns once it is claimed; the run goes on in the background.
   * Refuses when the job is already running (here or on another instance).
   */
  public async start(key: string, actor: Actor): Promise<{ readonly finished: Promise<void> }> {
    const job = this.definition(key);
    if (!(await this.claim(job.key, false))) {
      throw new ConflictError("This job is already running.");
    }
    return { finished: this.execute(job, actor, "manual") };
  }

  /** Runs every enabled job that is due and not running elsewhere. Never throws. */
  public async tick(): Promise<void> {
    if (this.ticking) {
      return;
    }
    this.ticking = true;
    try {
      for (const job of this.jobs) {
        if (await this.claim(job.key, true)) {
          await this.execute(job, SCHEDULER, "schedule");
        }
      }
    } catch (error: unknown) {
      this.logger.error(`Job check failed: ${error instanceof Error ? error.message : "unknown error"}`);
    } finally {
      this.ticking = false;
    }
  }

  private definition(key: string): JobDefinition {
    const job = this.jobs.find((candidate) => candidate.key === key);
    if (job === undefined) {
      throw new NotFoundError("Job not found.");
    }
    return job;
  }

  private async ensureRows(): Promise<void> {
    const em = this.database.fork();
    const existing = new Set((await em.find(Job, {}, { fields: ["key"] })).map((row) => row.key));
    for (const job of this.jobs.filter((candidate) => !existing.has(candidate.key))) {
      try {
        await em.insert(Job, { key: job.key, enabled: true, intervalHours: job.defaultIntervalHours, nextRunAt: new Date(Date.now() + job.defaultIntervalHours * HOUR_MS), updatedAt: new Date() });
      } catch (error: unknown) {
        // Another instance inserting it first is fine; anything else is worth knowing.
        if (!(error instanceof UniqueConstraintViolationException)) {
          this.logger.error(`Couldn't add job ${job.key}: ${error instanceof Error ? error.message : "unknown error"}`);
        }
      }
    }
  }

  /** Claims the job's lease with one conditional UPDATE, so only one caller (on any instance) wins. */
  private async claim(key: string, onlyIfDue: boolean): Promise<boolean> {
    const now = new Date();
    const free = { $or: [{ leaseUntil: null }, { leaseUntil: { $lt: now } }] };
    const where = onlyIfDue ? { key, enabled: true, nextRunAt: { $lte: now }, ...free } : { key, ...free };
    const claimed = await this.database.fork().nativeUpdate(Job, where, { leaseUntil: new Date(now.getTime() + LEASE_MS), leaseOwner: this.instance, lastStartedAt: now });
    return claimed > 0;
  }

  private async execute(job: JobDefinition, actor: Actor, trigger: "schedule" | "manual"): Promise<void> {
    let status: JobStatus = "ok";
    let result: JobResult | null = null;
    let failure: string | null = null;
    try {
      result = await job.run();
    } catch (error: unknown) {
      status = "failed";
      // Our own errors carry safe messages; anything else is logged in full and summarised.
      failure = error instanceof AppError ? error.message.slice(0, 500) : "Unexpected error; see the server log.";
      this.logger.error(`Job ${job.key} failed: ${error instanceof Error ? (error.stack ?? error.message) : "unknown error"}`);
    }
    try {
      const em = this.database.fork();
      const row = await em.findOne(Job, { key: job.key });
      const finished = new Date();
      await em.nativeUpdate(Job, { key: job.key, leaseOwner: this.instance }, {
        leaseUntil: null, leaseOwner: null, lastFinishedAt: finished, lastStatus: status, lastError: failure, lastResult: result,
        nextRunAt: new Date(finished.getTime() + (row?.intervalHours ?? job.defaultIntervalHours) * HOUR_MS),
      });
      await this.audit.record({ actor, action: "job.run", target: job.key, details: { trigger, status, ...(result ?? {}) } });
    } catch (error: unknown) {
      this.logger.error(`Couldn't record job ${job.key}: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  }

  private static view(row: Job, now: number): JobView {
    return {
      key: row.key,
      enabled: row.enabled,
      intervalHours: row.intervalHours,
      nextRunAt: row.enabled ? row.nextRunAt.toISOString() : null,
      running: row.leaseUntil != null && row.leaseUntil.getTime() > now,
      lastStartedAt: row.lastStartedAt?.toISOString() ?? null,
      lastFinishedAt: row.lastFinishedAt?.toISOString() ?? null,
      lastStatus: row.lastStatus ?? null,
      lastError: row.lastError ?? null,
      lastResult: row.lastResult ?? null,
    };
  }
}
