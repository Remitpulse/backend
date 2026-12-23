import { and, eq, lt, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { resources } from "../db/schema.js";
import { checkRegistration } from "../services/registrySync.js";
import { invalidateReads } from "../services/resourceService.js";
import { getLogger } from "../lib/logger.js";

const WORKER_INTERVAL_MS = 60_000;
const MAX_CHECKS = 3;

const retryCounts = new Map<string, number>();

let intervalHandle: ReturnType<typeof setInterval> | null = null;

export function startRetryPendingWorker(): void {
  getLogger().info(
    { event: "retry_worker_start", intervalMs: WORKER_INTERVAL_MS },
    "starting retry-pending worker",
  );

  tick();
  intervalHandle = setInterval(tick, WORKER_INTERVAL_MS);
}

export function stopRetryPendingWorker(): void {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
  retryCounts.clear();
}

async function tick(): Promise<void> {
  try {
    const cutoff = sql`NOW() - INTERVAL '5 minutes'`;

    const stuck = await db
      .select()
      .from(resources)
      .where(and(eq(resources.onchainStatus, "pending"), lt(resources.createdAt, cutoff)));

    if (stuck.length === 0) return;

    getLogger().info(
      { event: "retry_worker_tick", stuckCount: stuck.length },
      "found stuck resources to retry",
    );

    for (const resource of stuck) {
      await retryResource(resource);
    }
  } catch (err) {
    getLogger().error({ event: "retry_worker_tick_error", err }, "retry worker tick failed");
  }
}

/**
 * Settles a registration that never got a final answer. Only the creator can
 * sign one, so this checks the outcome and hands it back for a retry if nothing
 * arrived; it never registers on the creator's behalf.
 */
export async function retryResource(resource: typeof resources.$inferSelect): Promise<void> {
  const log = getLogger().child({ resourceId: resource.id });

  try {
    const outcome = await checkRegistration(resource);
    let status: "registered" | "failed";

    if (outcome === "missing") {
      const attempts = (retryCounts.get(resource.id) ?? 0) + 1;
      retryCounts.set(resource.id, attempts);
      if (attempts < MAX_CHECKS) return;
      status = "failed";
    } else {
      status = outcome === "registered" ? "registered" : "failed";
    }

    await db
      .update(resources)
      .set({ onchainStatus: status })
      .where(eq(resources.id, resource.id));
    invalidateReads(resource.id);
    retryCounts.delete(resource.id);
    log.info({ event: "pending_settled", outcome, status }, "pending registration settled");
  } catch (err) {
    // Usually the RPC being unavailable: leave it pending and look again later.
    log.error({ event: "pending_check_error", err }, "could not check pending registration");
  }
}
