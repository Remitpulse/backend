import { Router, type Router as RouterType } from "express";
import { probeDatabase, probeSorobanRpc } from "../lib/probes.js";
import { overallReadinessStatus } from "../lib/readiness.js";
import { isAccepting } from "../lib/lifecycle.js";
import { pgClient } from "../db/client.js";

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

// Debug DB endpoint
router.get("/debug/db", async (_req, res) => {
  try {
    // Use raw postgres client to avoid drizzle abstraction
    const result = await pgClient`SELECT current_database() as db, current_schema() as schema, version() as pg_version`;
    const tables = await pgClient`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`;
    const pubCount = await pgClient`SELECT count(*)::int as cnt FROM publishers`;
    const resCount = await pgClient`SELECT count(*)::int as cnt FROM resources`;
    res.json({
      connection: result[0],
      tables: tables.map((t: any) => t.table_name),
      publishers: pubCount[0].cnt,
      resources: resCount[0].cnt,
    });
  } catch (err: any) {
    res.status(500).json({
      error: err.message,
      code: err.code,
      detail: err.detail,
      hint: err.hint,
      query: err.query,
    });
  }
});

export default router;

