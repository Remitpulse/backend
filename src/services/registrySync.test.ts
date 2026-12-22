import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  row: undefined as Record<string, unknown> | undefined,
  record: null as Record<string, unknown> | null,
  saved: [] as Record<string, unknown>[],
}));

vi.mock("../db/client.js", () => ({
  db: {
    select: () => ({ from: () => ({ where: async () => (state.row ? [state.row] : []) }) }),
    update: () => ({
      set: (values: Record<string, unknown>) => {
        state.saved.push(values);
        return { where: async () => undefined };
      },
    }),
  },
}));
vi.mock("./registryClient.js", () => ({ getResource: async () => state.record }));
vi.mock("./resourceService.js", () => ({ invalidateReads: vi.fn() }));
vi.mock("../lib/logger.js", () => {
  const log = { info: vi.fn(), error: vi.fn(), warn: vi.fn(), child: () => log };
  return { getLogger: () => log };
});
vi.mock("../config.js", () => ({ config: {} }));

const { checkRegistration, syncFromChain } = await import("./registrySync.js");
const { changedResourceIds } = await import("../workers/eventListener.js");
const { retryResource } = await import("../workers/retryPendingWorker.js");

const mine = { id: "r1", walletAddress: "GCREATOR", onchainStatus: "registered", listed: true };
const onChain = { creator: "GCREATOR", price: 5_000_000n, listed: true };

beforeEach(() => {
  state.row = { ...mine };
  state.record = { ...onChain };
  state.saved = [];
});

describe("checkRegistration", () => {
  it("only accepts a record owned by the resource's wallet", async () => {
    expect(await checkRegistration(mine)).toBe("registered");
    state.record = { ...onChain, creator: "GATTACKER" };
    expect(await checkRegistration(mine)).toBe("wrong_owner");
    state.record = null;
    expect(await checkRegistration(mine)).toBe("missing");
  });
});

describe("syncFromChain", () => {
  it("does not redirect payments when a stranger registered the ID", async () => {
    state.row = { ...mine, onchainStatus: "none" };
    state.record = { ...onChain, creator: "GATTACKER" };
    expect(await syncFromChain("r1")).toBe(false);
    expect(state.saved).toEqual([]);
  });

  it("follows a real transfer and price change", async () => {
    state.record = { creator: "GNEWOWNER", price: 12_500_000n, listed: true };
    expect(await syncFromChain("r1")).toBe(true);
    expect(state.saved).toEqual([{ walletAddress: "GNEWOWNER", price: "1.25", listed: true }]);
  });

  it("never puts a delisted resource back on sale", async () => {
    state.row = { ...mine, listed: false };
    await syncFromChain("r1");
    expect(state.saved[0].listed).toBe(false);
  });
});

describe("pending registrations", () => {
  const pending = { ...mine, onchainStatus: "pending" } as never;

  it("fails when the ID belongs to someone else", async () => {
    state.record = { ...onChain, creator: "GATTACKER" };
    await retryResource(pending);
    expect(state.saved).toEqual([{ onchainStatus: "failed" }]);
  });

  it("waits before giving up on a missing record", async () => {
    state.record = null;
    await retryResource(pending);
    await retryResource(pending);
    expect(state.saved).toEqual([]);
    await retryResource(pending);
    expect(state.saved).toEqual([{ onchainStatus: "failed" }]);
  });
});

describe("changedResourceIds", () => {
  it("picks owner changes once and ignores registrations", () => {
    expect(
      changedResourceIds([
        ["register", "GSOMEONE"],
        ["setprice", "r1"],
        ["transfer", "r1"],
        ["setlisted", "r2"],
        ["updmeta", "r3"],
      ]),
    ).toEqual(["r1", "r2"]);
  });
});
