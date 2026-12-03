import express from "express";
import cors from "cors";
import path from "node:path";
import fs from "node:fs";
import { ROOT_DIR, ensureDbReady } from "./db/database.js";
import layersRouter from "./routes/layers.js";
import { posDamkarRouter, coverageRouter } from "./routes/posDamkar.js";
import kejadianRouter from "./routes/kejadian.js";
import bpsRouter from "./routes/bps.js";
import configRouter from "./routes/config.js";
import authRouter from "./routes/auth.js";
import { asyncHandler } from "./utils/asyncHandler.js";

const PORT = Number(process.env.PORT || 4000);
const clientDistPath = path.join(ROOT_DIR, "client/dist");

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(cors());
  app.use(express.json({ limit: "10mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", service: "webgis-damkar-bandar-lampung" });
  });

  app.use(
    "/api",
    asyncHandler(async (_req, _res, next) => {
      await ensureDbReady();
      next();
    }),
  );

  app.use("/api/auth", authRouter);
  app.use("/api/layers", layersRouter);
  app.use("/api/pos-damkar", posDamkarRouter);
  app.use("/api/coverage", coverageRouter);
  app.use("/api/kejadian", kejadianRouter);
  app.use("/api/bps-rekap", bpsRouter);
  app.use("/api/config", configRouter);

  app.use("/api", (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error("[API ERROR]", err);
    const message = err instanceof Error ? err.message : "Internal server error";
    res.status(500).json({ error: message });
  });

  // Serve static client bundle in production or if client/dist exists (local server)
  if (!process.env.VERCEL && fs.existsSync(clientDistPath)) {
    app.use(express.static(clientDistPath));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/")) {
        return next();
      }
      res.sendFile(path.join(clientDistPath, "index.html"));
    });
  }

  return app;
}

if (process.argv[1]?.endsWith("index.ts") || process.argv[1]?.endsWith("index.js")) {
  const app = createApp();
  app.listen(PORT, () => {
    console.log(`WebGIS Damkarmat API running on http://localhost:${PORT}`);
  });
}
