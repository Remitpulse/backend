import { Router, type Router as RouterType } from "express";
import { probeDatabase, probeSorobanRpc } from "../lib/probes.js";
import { overallReadinessStatus } from "../lib/readiness.js";
import { isAccepting } from "../lib/lifecycle.js";

const router: RouterType = Router();

router.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "remitpulse",
    timestamp: new Date().toISOString(),
  });
});

router.get("/health/ready", async (_req, res) => {
  if (!isAccepting()) {
    res.status(503).json({ status: "shutting_down", service: "remitpulse", timestamp: new Date().toISOString() });
    return;
  }
  const [database, sorobanRpc] = await Promise.all([probeDatabase(), probeSorobanRpc()]);
  const checks = { database, sorobanRpc };
  const status = overallReadinessStatus(checks);
  res.status(status === "ok" ? 200 : 503).json({ status, service: "remitpulse", checks, timestamp: new Date().toISOString() });
});

export default router;

