import { Router, Request, Response, NextFunction } from "express";
import { renderMetrics, metricsContentType } from "../metrics";
import { getAllCachedTokens } from "../tokenCache";
import { parseOr400 } from "../openapi/validation";
import { readyzQuerySchema } from "../openapi/schemas";
import { requestNetwork } from "../middleware/network";
import { enabledNetworks, type Network } from "../network";
import { prisma, getLastIndexedLedger } from "../db";
import { getLatestLedger } from "../rpc";
import {
  getIndexerStats,
  getAllIndexerStats,
  runningNetworks,
  isIndexerRunning,
  getIndexerUnstartedReason,
  getIndexerNetworkState,
  refreshIndexerNetworkStates,
} from "../indexer";
import { getDependencyStatus, dependencyStatusBoundMs } from "../dependencies";
import { cacheStatus } from "../cache/redis";

/**
 * System router for health, status, metrics, and readiness probes.
 *
 * Endpoints:
 *   GET /healthz  — K8s/Render liveness probe
 *   GET /metrics  — Prometheus scrape endpoint
 *   GET /tokens   — List of cached tokens
 *   GET /readyz   — K8s/Render readiness probe
 *   GET /status   — Detailed indexer status and health
 */
export function createSystemRouter(): Router {
  const router = Router();

  // ─── GET /healthz — K8s/Render liveness probe ───────────────────────────
  /**
   * Returns 200 as long as the process is alive.
   * Used by orchestrators to decide whether to restart the container.
   */
  router.get("/healthz", (_req: Request, res: Response) => {
    res.json({ ok: true, uptime: process.uptime() });
  });

  // ─── GET /metrics — Prometheus scrape endpoint ──────────────────────────
  /**
   * Indexer and process metrics in Prometheus text exposition format.
   *
   * Reads only in-process counters — no DB, no RPC — so it stays answerable
   * while the things it is reporting on are down, which is the point.
   */
  router.get("/metrics", async (_req: Request, res: Response, next: NextFunction) => {
    try {
      // Recompute stalled/never-started at scrape time so a loop that went
      // quiet since the last transition still alerts (#278).
      if (typeof refreshIndexerNetworkStates === "function") refreshIndexerNetworkStates();
      const body = await renderMetrics();
      res.setHeader("Content-Type", metricsContentType);
      res.send(body);
    } catch (err) {
      next(err);
    }
  });

  // ── GET /tokens ─────────────────────────────────────────────────────────────
  /**
   * Returns a list of all tokens encountered and cached by the indexer.
   */
  router.get("/tokens", (req: Request, res: Response) => {
    // Scoped to the selected network. Returning both chains' tokens from one
    // endpoint would put two different assets under the same contract id in a
    // single list, with no way for a caller to tell which is which.
    const network = requestNetwork(req);
    const tokens = getAllCachedTokens(network);
    res.json({ ok: true, network, tokens });
  });

  // ─── GET /readyz — K8s/Render readiness probe ───────────────────────────
  /**
   * Returns 200 when database connection is alive.
   * Degrades to 200 with status "degraded" when only RPC/indexer is down.
   * Returns 503 with status "down" only when DB is dead.
   */
  router.get("/readyz", async (_req: Request, res: Response) => {
    const parsed = parseOr400(readyzQuerySchema, _req.query, res);
    if (!parsed) return;
    const { maxLag } = parsed;
    const selected = requestNetwork(_req);

    // The DB is one process-wide connection, so it is checked once rather than
    // per network — a dead database is not a per-chain condition.
    let dbUp: boolean;
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbUp = true;
    } catch {
      dbUp = false;
    }

    /** RPC reachability plus indexer lag for one network. */
    const checkNetwork = async (net: Network) => {
      let latest: number | null = null;
      let rpc = false;
      try {
        latest = await getLatestLedger(net);
        rpc = typeof latest === "number" && latest > 0;
      } catch {
        rpc = false;
      }

      let lastIndexed: number | null = null;
      let indexerCaughtUp = false;
      try {
        lastIndexed = await getLastIndexedLedger(net);
        const lag = lastIndexed !== null && latest !== null ? latest - lastIndexed : Infinity;
        indexerCaughtUp = lag <= maxLag;
      } catch {
        indexerCaughtUp = false;
      }

      return {
        checks: { db: dbUp, rpc, indexerCaughtUp },
        lastIndexedLedger: lastIndexed,
        latestLedger: latest,
        lagLedgers: latest !== null && lastIndexed !== null ? latest - lastIndexed : null,
      };
    };

    // Report every enabled network, not just the selected one: an orchestrator
    // probing readiness needs to see one chain falling behind while the other
    // is fine, which a single merged verdict cannot express (#163).
    const networks = enabledNetworks();
    const results = await Promise.all(networks.map(async (net) => [net, await checkNetwork(net)] as const));
    const byNetwork = Object.fromEntries(results);

    // Top-level fields describe the selected network so existing single-network
    // consumers see exactly the shape they saw before.
    const selectedResult = byNetwork[selected] ?? (await checkNetwork(selected));
    const checks = selectedResult.checks;
    const lastIndexed = selectedResult.lastIndexedLedger;
    const allHealthy = Object.values(checks).every(Boolean);

    if (!checks.db) {
      res.status(503).json({ ok: false, status: "down", network: selected, checks, networks: byNetwork });
    } else {
      const status = allHealthy ? "healthy" : "degraded";
      if (!allHealthy) {
        res.setHeader("X-Data-Stale", "true");
        if (lastIndexed !== null) {
          res.setHeader("X-As-Of-Ledger", String(lastIndexed));
        }
      }
      res.json({
        ok: true,
        status,
        network: selected,
        checks,
        networks: byNetwork,
        ...(lastIndexed !== null ? { as_of_ledger: lastIndexed } : {}),
        ...(allHealthy ? {} : { stale: true }),
      });
    }
  });

  // ─── GET /status ─────────────────────────────────────────────────────────
  /**
   * Returns indexer health status: "healthy", "degraded", or "down".
   */
  router.get("/status", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const selected = requestNetwork(req);
      const [lastIndexedResult, latestLedgerResult] = await Promise.allSettled([
        getLastIndexedLedger(selected),
        getLatestLedger(selected),
      ]);

      if (lastIndexedResult.status === "rejected") {
        res.status(503).json({
          ok: false,
          status: "down",
          error: "Database unavailable",
          code: "internal_error",
        });
        return;
      }

      const lastIndexedLedger = lastIndexedResult.value;
      const rpcSuccess = latestLedgerResult.status === "fulfilled" && typeof latestLedgerResult.value === "number";
      const latestLedger = rpcSuccess ? latestLedgerResult.value : null;
      const stats = getIndexerStats(selected);
      const dependencies = getDependencyStatus();

      // Per-network progress (#161). The top-level fields above stay as they
      // were so existing consumers are unaffected; this reports each loop
      // separately, which is the only way to see one chain falling behind
      // while the other is healthy.
      const networks = enabledNetworks();
      const loopStats = getAllIndexerStats();
      const perNetwork = await Promise.all(
        networks.map(async (net) => {
          const [indexed, tip] = await Promise.allSettled([
            getLastIndexedLedger(net),
            getLatestLedger(net),
          ]);
          const indexedLedger = indexed.status === "fulfilled" ? indexed.value : null;
          const tipLedger =
            tip.status === "fulfilled" && typeof tip.value === "number" ? tip.value : null;
          const isRunning =
            typeof isIndexerRunning === "function"
              ? isIndexerRunning(net)
              : (loopStats[net] !== undefined || runningNetworks().includes(net));
          const unstartedReason =
            !isRunning && typeof getIndexerUnstartedReason === "function"
              ? getIndexerUnstartedReason(net)
              : undefined;
          const state =
            typeof getIndexerNetworkState === "function"
              ? getIndexerNetworkState(net)
              : isRunning ? "running" : "never_started";
          return [
            net,
            {
              lastIndexedLedger: indexedLedger,
              latestLedger: tipLedger,
              lagLedgers:
                tipLedger !== null ? tipLedger - (indexedLedger ?? tipLedger) : null,
              running: isRunning,
              state,
              ...(unstartedReason ? { reason: unstartedReason } : {}),
              ...(loopStats[net] ?? {}),
            },
          ] as const;
        })
      );
      const byNetwork = Object.fromEntries(perNetwork);
      // Top-level signal (#278): an enabled network that never started or has
      // stalled must not hide behind ok:true/healthy. Still non-fatal — ok
      // stays true and the API keeps serving (the naira rails never touch RPC).
      const notRunning = perNetwork
        .filter(([, v]) => v.state !== "running")
        .map(([network, v]) => ({ network, state: v.state }));
      const indexing = {
        state: notRunning.length === 0 ? "running" : notRunning[0].state,
        notRunning,
      };

      if (rpcSuccess && latestLedger !== null && dependencies.railsUsable && notRunning.length === 0) {
        res.json({
          ok: true,
          status: "healthy",
          // Which network the top-level fields describe. `networks` below
          // reports every loop regardless of the selector.
          network: selected,
          lastIndexedLedger,
          // snake_case alias alongside the camelCase field, for consumers that
          // read the same name the metric is exported under. Both always agree.
          last_indexed_ledger: lastIndexedLedger,
          latestLedger,
          lagLedgers: latestLedger - (lastIndexedLedger ?? latestLedger),
          ...stats,
          networks: byNetwork,
          indexing,
          dependencies,
          dependency_status_bound_ms: dependencyStatusBoundMs,
          cache: cacheStatus(),
        });
      } else {
        res.setHeader("X-Data-Stale", "true");
        if (lastIndexedLedger !== null) {
          res.setHeader("X-As-Of-Ledger", String(lastIndexedLedger));
        }
        res.json({
          ok: true,
          status: "degraded",
          network: selected,
          stale: true,
          as_of_ledger: lastIndexedLedger ?? undefined,
          lastIndexedLedger,
          last_indexed_ledger: lastIndexedLedger,
          latestLedger: rpcSuccess ? latestLedger : null,
          lagLedgers: rpcSuccess && latestLedger !== null ? latestLedger - (lastIndexedLedger ?? latestLedger) : null,
          ...stats,
          // Also reported when degraded — with two loops, "RPC is down" is
          // usually true of one chain only, and the top-level nulls above
          // cannot say which.
          networks: byNetwork,
          indexing,
          dependencies,
          dependency_status_bound_ms: dependencyStatusBoundMs,
          cache: cacheStatus(),
        });
      }
    } catch (err) {
      next(err);
    }
  });

  return router;
}
