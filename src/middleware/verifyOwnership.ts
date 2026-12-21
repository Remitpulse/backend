import type { NextFunction, Request, Response } from "express";
import { apiKeyAuth } from "./apiKeyAuth.js";

/**
 * Saving a result against a resource changes whether it is listed, so only its
 * publisher may do it. Runs before the paywall, so nobody is charged for a
 * request that will be refused. Checks without a resourceId stay open.
 */
export async function requireResourceOwner(req: Request, res: Response, next: NextFunction) {
  const resourceId: unknown = req.body?.resourceId;
  if (resourceId === undefined) {
    next();
    return;
  }

  await apiKeyAuth(req, res, async () => {
    // Loaded on demand so open checks do not pull in the database and storage.
    const { getResourceById } = await import("../services/resourceService.js");
    const resource = typeof resourceId === "string" ? await getResourceById(resourceId) : null;
    if (!resource || resource.publisherId !== req.publisher!.id) {
      res.status(404).json({ error: "Resource not found or not owned by you" });
      return;
    }
    next();
  });
}
