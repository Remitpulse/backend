import { beforeEach, describe, expect, it, vi } from "vitest";

const getResourceById = vi.fn();
vi.mock("../services/resourceService.js", () => ({ getResourceById }));
vi.mock("./apiKeyAuth.js", () => ({
  apiKeyAuth: async (req: any, res: any, next: () => Promise<void>) => {
    if (!req.headers["x-api-key"]) return res.status(401).json({});
    req.publisher = { id: "me" };
    await next();
  },
}));

const { requireResourceOwner } = await import("./verifyOwnership.js");

async function run(body: unknown, headers: Record<string, string> = {}) {
  const res: any = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  const next = vi.fn();
  await requireResourceOwner({ body, headers } as any, res, next);
  return { res, next };
}

describe("requireResourceOwner", () => {
  beforeEach(() => getResourceById.mockReset());

  it("lets checks without a resourceId through", async () => {
    expect((await run({ content: "x" })).next).toHaveBeenCalled();
  });

  it("requires a key when a resourceId is given", async () => {
    const { res, next } = await run({ resourceId: "r1" });
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("refuses another publisher's resource", async () => {
    getResourceById.mockResolvedValue({ publisherId: "someone-else" });
    const { res, next } = await run({ resourceId: "r1" }, { "x-api-key": "k" });
    expect(res.status).toHaveBeenCalledWith(404);
    expect(next).not.toHaveBeenCalled();
  });

  it("allows the owner", async () => {
    getResourceById.mockResolvedValue({ publisherId: "me" });
    expect((await run({ resourceId: "r1" }, { "x-api-key": "k" })).next).toHaveBeenCalled();
  });
});
