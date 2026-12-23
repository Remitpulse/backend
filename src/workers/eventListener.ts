import { config } from "../config.js";
import { getLogger } from "../lib/logger.js";
import { syncFromChain } from "../services/registrySync.js";

const POLL_INTERVAL_MS = 30_000;
const PAGE_LIMIT = 100;
/** About a day. Covers restarts; syncing the same resource twice is harmless. */
const LOOKBACK_LEDGERS = 17_280;

/** Changes an owner can make outside this API. */
const SYNCED_EVENTS = new Set(["setprice", "transfer", "setlisted"]);

let intervalHandle: ReturnType<typeof setInterval> | null = null;
let cursor: string | undefined;
let polling = false;

/**
 * IDs of resources changed by the given events. Only the ID is used: the values
 * themselves are read back from the contract.
 */
export function changedResourceIds(topics: unknown[][]): string[] {
  const ids = new Set<string>();
  for (const [name, id] of topics) {
    if (SYNCED_EVENTS.has(String(name)) && typeof id === "string") ids.add(id);
  }
  return [...ids];
}

export async function pollEvents(): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    const { rpc, scValToNative } = await import("@stellar/stellar-sdk");
    const server = new rpc.Server(config.SOROBAN_RPC_URL);
    const filters = [
      { type: "contract" as const, contractIds: [config.REGISTRY_CONTRACT_ID] },
    ];

    let more = true;
    while (more) {
      const page = cursor
        ? await server.getEvents({ filters, cursor, limit: PAGE_LIMIT })
        : await server.getEvents({
            filters,
            startLedger: Math.max(
              1,
              (await server.getLatestLedger()).sequence - LOOKBACK_LEDGERS,
            ),
            limit: PAGE_LIMIT,
          });

      const topics = page.events.map((event) => event.topic.map((part) => scValToNative(part)));
      for (const id of changedResourceIds(topics)) {
        if (await syncFromChain(id)) {
          getLogger().info({ event: "registry_synced", resourceId: id }, "synced from chain");
        }
      }
      // Advance only after the page is handled, so a failure is retried.
      cursor = page.cursor;
      more = page.events.length === PAGE_LIMIT;
    }
  } catch (err) {
    getLogger().error({ event: "event_listener_poll_error", err }, "event polling failed");
  } finally {
    polling = false;
  }
}

export function startEventListener(): void {
  getLogger().info(
    {
      event: "event_listener_start",
      intervalMs: POLL_INTERVAL_MS,
      contractId: config.REGISTRY_CONTRACT_ID,
    },
    "starting registry event listener",
  );
  void pollEvents();
  intervalHandle = setInterval(pollEvents, POLL_INTERVAL_MS);
}

export function stopEventListener(): void {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
}
