import { Queue, Worker, JobsOptions, Job } from "bullmq";
import { env } from "../config.js";
import { isAuthScopeV2Enabled } from "./scope.js";

export interface JobActorContext {
  actorId: string;
  tenantId: string;
}

function jobActorData(context?: JobActorContext) {
  if (!isAuthScopeV2Enabled()) return {};
  if (!context?.actorId || !context?.tenantId) {
    throw new Error("WORKER_UNAUTHORIZED");
  }
  return { actorId: context.actorId, tenantId: context.tenantId };
}

const QUEUE_ACTION = "automatizaciones-action";
const QUEUE_CAMPAIGN = "email-campaign-send";
const QUEUE_TASK_DUE = "tarea-vencimiento";
const QUEUE_SEQUENCE = "email-sequence-step";

function redisOptions() {
  const url = new URL(env.REDIS_URL);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    password: url.password || undefined,
    username: url.username || undefined,
    maxRetriesPerRequest: null as null,
    enableReadyCheck: false,
    lazyConnect: false,
  };
}

const defaultJobOptions: JobsOptions = {
  attempts: 3,
  backoff: { type: "exponential", delay: 5000 },
  removeOnComplete: { age: 7 * 24 * 3600, count: 1000 },
  removeOnFail: { age: 30 * 24 * 3600 },
};

let actionQueue: Queue | null = null;
let campaignQueue: Queue | null = null;
let taskQueue: Queue | null = null;
let sequenceQueue: Queue | null = null;

export function getActionQueue(): Queue {
  if (!actionQueue) {
    actionQueue = new Queue(QUEUE_ACTION, {
      connection: redisOptions(),
      defaultJobOptions,
    });
  }
  return actionQueue;
}

export function getCampaignQueue(): Queue {
  if (!campaignQueue) {
    campaignQueue = new Queue(QUEUE_CAMPAIGN, {
      connection: redisOptions(),
      defaultJobOptions,
    });
  }
  return campaignQueue;
}

export function getTaskQueue(): Queue {
  if (!taskQueue) {
    taskQueue = new Queue(QUEUE_TASK_DUE, {
      connection: redisOptions(),
      defaultJobOptions,
    });
  }
  return taskQueue;
}

export function getSequenceQueue(): Queue {
  if (!sequenceQueue) {
    sequenceQueue = new Queue(QUEUE_SEQUENCE, {
      connection: redisOptions(),
      defaultJobOptions,
    });
  }
  return sequenceQueue;
}

export async function scheduleAction(
  action: Record<string, any>,
  context: Record<string, any>,
  delaySeconds: number,
): Promise<string> {
  const delay = Math.max(0, Math.round(delaySeconds * 1000));
  const job = await getActionQueue().add(
    "execute-action",
    { action, context },
    {
      delay,
      jobId: `auto-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    },
  );
  return job.id!;
}

export async function scheduleCampaignSend(
  campaignId: string,
  when: Date,
  context?: JobActorContext,
): Promise<string | null> {
  const actorData = jobActorData(context);
  const ms = when.getTime() - Date.now();
  if (ms <= 0) return null;
  const job = await getCampaignQueue().add(
    "send-campaign",
    { campaignId, ...actorData },
    { delay: ms, jobId: `campaign-${campaignId}` },
  );
  return job.id!;
}

export async function scheduleSequenceStep(
  sequenceId: string,
  enrollmentId: string,
  stepIndex: number,
  when: Date,
  context?: JobActorContext,
): Promise<string | null> {
  const actorData = jobActorData(context);
  const ms = when.getTime() - Date.now();
  if (ms <= 0) return null;
  const job = await getSequenceQueue().add(
    "process-sequence-step",
    { sequenceId, enrollmentId, stepIndex, ...actorData },
    { delay: ms, jobId: `seq-${sequenceId}-${enrollmentId}-${stepIndex}` },
  );
  return job.id!;
}

export async function scheduleTaskDueReminder(
  taskId: string,
  when: Date,
  context?: JobActorContext,
): Promise<string | null> {
  const actorData = jobActorData(context);
  const ms = when.getTime() - Date.now();
  if (ms <= 0) return null;
  const job = await getTaskQueue().add(
    "task-due",
    { taskId, ...actorData },
    { delay: ms, jobId: `task-${taskId}` },
  );
  return job.id!;
}

export async function cancelJob(queue: Queue, jobId: string): Promise<void> {
  const job = await queue.getJob(jobId);
  if (job) await job.remove();
}

export async function closeQueues(): Promise<void> {
  await Promise.all(
    [actionQueue, campaignQueue, taskQueue, sequenceQueue]
      .filter(Boolean)
      .map((q) => q!.close()),
  );
  actionQueue = null;
  campaignQueue = null;
  taskQueue = null;
  sequenceQueue = null;
}

type Processor = (job: Job) => Promise<void>;

export function createWorker(queueName: string, processor: Processor): Worker {
  return new Worker(queueName, processor, {
    connection: redisOptions(),
    concurrency: 5,
    lockDuration: 60000,
  });
}

export const QUEUES = {
  ACTION: QUEUE_ACTION,
  CAMPAIGN: QUEUE_CAMPAIGN,
  TASK_DUE: QUEUE_TASK_DUE,
  SEQUENCE: QUEUE_SEQUENCE,
} as const;

export async function startBullWorkers(): Promise<void> {
  // Workers are started in worker.ts by importing createWorker and creating workers there
  // This function exists for compatibility with worker.ts
  console.log("BullMQ workers will be started by worker.ts");
}
