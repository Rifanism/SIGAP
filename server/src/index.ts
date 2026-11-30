import express from "express";
import cors from "cors";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { getDb } from "./db/database.js";
import layersRouter from "./routes/layers.js";
import { posDamkarRouter, coverageRouter } from "./routes/posDamkar.js";
import kejadianRouter from "./routes/kejadian.js";
import bpsRouter from "./routes/bps.js";
import configRouter from "./routes/config.js";
import authRouter from "./routes/auth.js";

const PORT = Number(process.env.PORT || 4000);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientDistPath = path.resolve(__dirname, "../../client/dist");

export function createApp() {
  getDb(); // Initialize schema & seed on startup
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "10mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", service: "webgis-damkar-bandar-lampung" });
  });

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

  // Serve static client bundle in production or if client/dist exists
  if (fs.existsSync(clientDistPath)) {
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
