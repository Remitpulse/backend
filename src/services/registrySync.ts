import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { resources } from "../db/schema.js";
import { getLogger } from "../lib/logger.js";
import { forgetOnChainPrice, stroopsToUsdc } from "../lib/stellarRegistry.js";
import { getResource } from "./registryClient.js";
import { invalidateReads } from "./resourceService.js";

export type RegistrationCheck = "registered" | "missing" | "wrong_owner";

/**
 * Compare a resource with its on-chain record. Anyone can register any ID, so a
 * record only counts when it names this resource's wallet as the owner.
 */
export async function checkRegistration(resource: {
  id: string;
  walletAddress: string;
}): Promise<RegistrationCheck> {
  const record = await getResource(resource.id);
  if (!record) return "missing";
  if (record.creator === resource.walletAddress) return "registered";
  getLogger().error(
    {
      event: "registration_wrong_owner",
      resourceId: resource.id,
      expected: resource.walletAddress,
      onChainCreator: record.creator,
    },
    "resource ID is registered on-chain to a different wallet",
  );
  return "wrong_owner";
}

/**
 * Copy the on-chain price, owner and listing state into the database.
 *
 * Only resources whose ownership was already confirmed are touched. Otherwise a
 * stranger could register someone's ID, transfer it, and have the payments
 * redirected to themselves.
 */
export async function syncFromChain(id: string): Promise<boolean> {
  const [row] = await db.select().from(resources).where(eq(resources.id, id));
  if (!row || row.onchainStatus !== "registered") return false;

  const record = await getResource(id);
  if (!record) return false;

  await db
    .update(resources)
    .set({
      price: stroopsToUsdc(BigInt(record.price)).replace(/\.?0+$/, ""),
      walletAddress: record.creator,
      // The chain can take a resource off sale, but cannot undo a delisting here.
      listed: row.listed && record.listed,
    })
    .where(eq(resources.id, id));
  forgetOnChainPrice(id);
  invalidateReads(id);
  return true;
}
