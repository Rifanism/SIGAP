import { Router } from "express";
import { DEFAULT_CONFIG, getSystemConfig, saveSystemConfig } from "../db/database.js";
import { requireAdmin } from "../middleware/requireAdmin.js";

const router = Router();

router.get("/", (_req, res) => {
  res.json(getSystemConfig());
});

router.put("/", requireAdmin, (req, res) => {
  const current = getSystemConfig();
  const body = req.body ?? {};
  const next = {
    coverage: {
      ...current.coverage,
      ...(body.coverage ?? {}),
      speedsKmh: {
        ...current.coverage.speedsKmh,
        ...(body.coverage?.speedsKmh ?? {}),
      },
    },
    choropleth: {
      ...current.choropleth,
      ...(body.choropleth ?? {}),
    },
  };
  res.json(saveSystemConfig(next));
});

router.post("/reset", requireAdmin, (_req, res) => {
  res.json(saveSystemConfig(DEFAULT_CONFIG));
});

export default router;
