import { Router } from "express";
import { DEFAULT_CONFIG, getSystemConfig, saveSystemConfig } from "../db/database.js";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const router = Router();

router.get(
  "/",
  asyncHandler(async (_req, res) => {
    res.json(await getSystemConfig());
  }),
);

router.put(
  "/",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const current = await getSystemConfig();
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
    res.json(await saveSystemConfig(next));
  }),
);

router.post(
  "/reset",
  requireAdmin,
  asyncHandler(async (_req, res) => {
    res.json(await saveSystemConfig(DEFAULT_CONFIG));
  }),
);

export default router;
