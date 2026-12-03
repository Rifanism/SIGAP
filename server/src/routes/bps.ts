import { Router } from "express";
import { getPool } from "../db/database.js";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { NAMA_BULAN } from "../utils/kecamatanNormalizer.js";
import type { RekapBpsRecord } from "../types.js";

const router = Router();

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const pool = getPool();
    const { tahun } = req.query;

    const bpsResult =
      tahun && tahun !== "all"
        ? await pool.query<RekapBpsRecord>(
            "SELECT * FROM rekap_bps_bulanan WHERE tahun = $1 ORDER BY tahun, bulan",
            [Number(tahun)],
          )
        : await pool.query<RekapBpsRecord>("SELECT * FROM rekap_bps_bulanan ORDER BY tahun, bulan");

    const mappedResult = await pool.query<{ tahun: number; bulan: number; terpetakan: number }>(
      "SELECT tahun, bulan, COUNT(*)::int AS terpetakan FROM kejadian_kebakaran GROUP BY tahun, bulan",
    );

    const mappedMap = new Map<string, number>();
    for (const m of mappedResult.rows) {
      mappedMap.set(`${m.tahun}-${m.bulan}`, Number(m.terpetakan));
    }

    const enriched = bpsResult.rows.map((r) => ({
      ...r,
      terpetakan_kecamatan: mappedMap.get(`${r.tahun}-${r.bulan}`) ?? 0,
    }));

    res.json(enriched);
  }),
);

router.post(
  "/",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const pool = getPool();
    const {
      tahun,
      bulan,
      kompor = 0,
      lampu = 0,
      listrik = 0,
      rokok = 0,
      lain_lain = 0,
      jumlah_total,
      sumber = "BPS / Damkarmat Kota Bandar Lampung",
    } = req.body;

    const yr = Number(tahun);
    const mo = Number(bulan);
    if (!Number.isInteger(yr) || !Number.isInteger(mo) || mo < 1 || mo > 12) {
      res.status(400).json({ error: "tahun dan bulan (1-12) wajib valid." });
      return;
    }

    const total =
      jumlah_total !== undefined && jumlah_total !== ""
        ? Number(jumlah_total)
        : Number(kompor) + Number(lampu) + Number(listrik) + Number(rokok) + Number(lain_lain);

    const upsertRes = await pool.query<RekapBpsRecord>(
      `INSERT INTO rekap_bps_bulanan (tahun, bulan, nama_bulan, kompor, lampu, listrik, rokok, lain_lain, jumlah_total, sumber)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT(tahun, bulan) DO UPDATE SET
         kompor = EXCLUDED.kompor,
         lampu = EXCLUDED.lampu,
         listrik = EXCLUDED.listrik,
         rokok = EXCLUDED.rokok,
         lain_lain = EXCLUDED.lain_lain,
         jumlah_total = EXCLUDED.jumlah_total,
         sumber = EXCLUDED.sumber
       RETURNING *`,
      [
        yr,
        mo,
        NAMA_BULAN[mo] ?? String(mo),
        Number(kompor),
        Number(lampu),
        Number(listrik),
        Number(rokok),
        Number(lain_lain),
        total,
        String(sumber),
      ],
    );

    res.json(upsertRes.rows[0]);
  }),
);

router.delete(
  "/:id",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const pool = getPool();
    const id = Number(req.params.id);
    const info = await pool.query("DELETE FROM rekap_bps_bulanan WHERE id = $1", [id]);
    if (info.rowCount === 0) {
      res.status(404).json({ error: "Baris rekap BPS tidak ditemukan." });
      return;
    }
    res.json({ deleted: true, id });
  }),
);

export default router;
