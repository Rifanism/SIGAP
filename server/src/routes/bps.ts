import { Router } from "express";
import { getDb } from "../db/database.js";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { NAMA_BULAN } from "../utils/kecamatanNormalizer.js";
import type { RekapBpsRecord } from "../types.js";

const router = Router();

router.get("/", (req, res) => {
  const db = getDb();
  const { tahun } = req.query;

  const bpsRows = (
    tahun && tahun !== "all"
      ? db.prepare("SELECT * FROM rekap_bps_bulanan WHERE tahun = ? ORDER BY tahun, bulan").all(Number(tahun))
      : db.prepare("SELECT * FROM rekap_bps_bulanan ORDER BY tahun, bulan").all()
  ) as unknown as RekapBpsRecord[];

  const mappedCounts = db
    .prepare("SELECT tahun, bulan, COUNT(*) AS terpetakan FROM kejadian_kebakaran GROUP BY tahun, bulan")
    .all() as { tahun: number; bulan: number; terpetakan: number }[];

  const mappedMap = new Map<string, number>();
  for (const m of mappedCounts) {
    mappedMap.set(`${m.tahun}-${m.bulan}`, Number(m.terpetakan));
  }

  const enriched = bpsRows.map((r) => ({
    ...r,
    terpetakan_kecamatan: mappedMap.get(`${r.tahun}-${r.bulan}`) ?? 0,
  }));

  res.json(enriched);
});

router.post("/", requireAdmin, (req, res) => {
  const db = getDb();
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

  db.prepare(
    `INSERT INTO rekap_bps_bulanan (tahun, bulan, nama_bulan, kompor, lampu, listrik, rokok, lain_lain, jumlah_total, sumber)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tahun, bulan) DO UPDATE SET
       kompor = excluded.kompor,
       lampu = excluded.lampu,
       listrik = excluded.listrik,
       rokok = excluded.rokok,
       lain_lain = excluded.lain_lain,
       jumlah_total = excluded.jumlah_total,
       sumber = excluded.sumber`,
  ).run(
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
  );

  const row = db.prepare("SELECT * FROM rekap_bps_bulanan WHERE tahun = ? AND bulan = ?").get(yr, mo);
  res.json(row);
});

router.delete("/:id", requireAdmin, (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const info = db.prepare("DELETE FROM rekap_bps_bulanan WHERE id = ?").run(id);
  if (info.changes === 0) {
    res.status(404).json({ error: "Baris rekap BPS tidak ditemukan." });
    return;
  }
  res.json({ deleted: true, id });
});

export default router;
