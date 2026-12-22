import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./logger.js", () => ({
  getLogger: () => ({ info: vi.fn(), error: vi.fn() }),
  setVerifiedPaymentPayer: vi.fn(),
}));

const { createLoggingFacilitatorClient } = await import("./loggingFacilitator.js");

let server: Server | undefined;
afterEach(() => server?.close());

/** Calls every endpoint of a real HTTP server and returns the auth it received. */
async function authSeenWith(apiKey?: string) {
  const seen: Record<string, string | undefined> = {};
  server = createServer((req, res) => {
    const name = req.url!.split("/").pop()!;
    seen[name] = req.headers.authorization;
    const bodies: Record<string, unknown> = {
      verify: { isValid: true, payer: "GPAYER" },
      settle: { success: true, transaction: "tx", network: "stellar:testnet", payer: "GPAYER" },
      supported: { kinds: [], extensions: [], signers: {} },
    };
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(bodies[name]));
  });
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number };
  const client = createLoggingFacilitatorClient(`http://127.0.0.1:${port}`, apiKey);
  const payload = { x402Version: 2 } as never;
  const requirements = { network: "stellar:testnet" } as never;
  await client.verify(payload, requirements);
  await client.settle(payload, requirements);
  await client.getSupported();
  return seen;
}

describe("payment service authorization", () => {
  it("sends the key to every endpoint", async () => {
    expect(await authSeenWith("test-key")).toEqual({
      verify: "Bearer test-key",
      settle: "Bearer test-key",
      supported: "Bearer test-key",
    });
  });

  it("sends nothing without a key", async () => {
    expect(await authSeenWith()).toEqual({
      verify: undefined,
      settle: undefined,
      supported: undefined,
    });
  });
});
