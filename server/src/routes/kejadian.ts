import { Router } from "express";
import multer from "multer";
import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import { getDb } from "../db/database.js";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { validatePointInBandarLampung } from "../services/boundaryValidator.js";
import { normalizeKecamatan } from "../utils/kecamatanNormalizer.js";
import type { KejadianRecord } from "../types.js";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

function buildFilterQuery(query: Record<string, unknown>) {
  const where: string[] = [];
  const params: (string | number)[] = [];

  if (query.tahun && query.tahun !== "all") {
    where.push("tahun = ?");
    params.push(Number(query.tahun));
  }
  if (query.bulan && query.bulan !== "all") {
    where.push("bulan = ?");
    params.push(Number(query.bulan));
  }
  if (query.kecamatan && query.kecamatan !== "all") {
    const norm = normalizeKecamatan(String(query.kecamatan));
    where.push("kecamatan = ?");
    params.push(norm ? norm.displayName : String(query.kecamatan));
  }
  if (query.penyebab && query.penyebab !== "all") {
    where.push("penyebab = ?");
    params.push(String(query.penyebab));
  }
  if (query.sumber && query.sumber !== "all") {
    where.push("sumber_tipe = ?");
    params.push(String(query.sumber));
  }

  return {
    whereClause: where.length > 0 ? `WHERE ${where.join(" AND ")}` : "",
    params,
  };
}

router.get("/", (req, res) => {
  const db = getDb();
  const { whereClause, params } = buildFilterQuery(req.query);
  const rows = db
    .prepare(`SELECT * FROM kejadian_kebakaran ${whereClause} ORDER BY tanggal DESC, id DESC`)
    .all(...params) as unknown as KejadianRecord[];
  res.json(rows);
});

router.get("/geojson", (req, res) => {
  const db = getDb();
  const { whereClause, params } = buildFilterQuery(req.query);
  const rows = db
    .prepare(`SELECT * FROM kejadian_kebakaran ${whereClause} ORDER BY tanggal DESC, id DESC`)
    .all(...params) as unknown as KejadianRecord[];

  res.json({
    type: "FeatureCollection",
    features: rows.map((r) => ({
      type: "Feature",
      properties: { ...r },
      geometry: {
        type: "Point",
        coordinates: [r.lon, r.lat],
      },
    })),
  });
});

router.get("/template-csv", (_req, res) => {
  const sample = [
    {
      tanggal: "2026-11-15",
      kecamatan: "Tanjung Karang Pusat",
      kelurahan: "Palapa",
      alamat: "Jl. Cut Nyak Dien",
      lat: "-5.417599",
      lon: "105.249312",
      penyebab: "Listrik",
      objek_terdampak: "Permukiman",
      korban_jiwa: "0",
      kerugian_juta: "75",
      sumber_tipe: "BERITA",
      sumber_judul: "Contoh Laporan Kebakaran",
      sumber_url: "https://contoh-berita.id/kejadian",
      petugas_input: "Operator Damkar",
    },
  ];
  const csv = stringify(sample, { header: true });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="template_kejadian_kebakaran.csv"');
  res.send(csv);
});

router.get("/export", (req, res) => {
  const db = getDb();
  const format = String(req.query.format || "csv").toLowerCase();
  const { whereClause, params } = buildFilterQuery(req.query);
  const rows = db
    .prepare(`SELECT * FROM kejadian_kebakaran ${whereClause} ORDER BY tanggal DESC, id DESC`)
    .all(...params) as unknown as KejadianRecord[];

  if (format === "geojson") {
    res.setHeader("Content-Type", "application/geo+json; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="kejadian_kebakaran_bandar_lampung.geojson"');
    res.json({
      type: "FeatureCollection",
      features: rows.map((r) => ({
        type: "Feature",
        properties: { ...r },
        geometry: { type: "Point", coordinates: [r.lon, r.lat] },
      })),
    });
    return;
  }

  const csv = stringify(rows, { header: true });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="kejadian_kebakaran_bandar_lampung.csv"');
  res.send(csv);
});

router.post("/", requireAdmin, (req, res) => {
  const db = getDb();
  const {
    tanggal,
    kecamatan,
    kelurahan = "",
    alamat = "",
    lat,
    lon,
    penyebab = "Lain-Lain",
    objek_terdampak = "Permukiman",
    korban_jiwa = 0,
    kerugian_juta = 0,
    sumber_tipe = "INPUT_WEB",
    sumber_judul = "",
    sumber_url = "",
    petugas_input = "",
  } = req.body;

  if (!tanggal || !/^\d{4}-\d{2}-\d{2}$/.test(String(tanggal))) {
    res.status(400).json({ error: "tanggal wajib berformat YYYY-MM-DD." });
    return;
  }

  const norm = normalizeKecamatan(kecamatan);
  if (!norm) {
    res.status(400).json({ error: `Kecamatan '${kecamatan}' tidak valid untuk Kota Bandar Lampung.` });
    return;
  }

  const hasExplicitCoord =
    lat !== undefined && lat !== "" && lat !== null && lon !== undefined && lon !== "" && lon !== null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lon));

  if (!hasExplicitCoord) {
    res.status(400).json({ error: "Koordinat lokasi (lat, lon) wajib diisi dengan angka valid." });
    return;
  }

  const check = validatePointInBandarLampung(Number(lat), Number(lon));
  if (!check.valid) {
    res.status(400).json({
      error: `Koordinat (${lat}, ${lon}) tidak valid: berada di luar batas wilayah Kota Bandar Lampung.`,
    });
    return;
  }

  const finalLat = Number(lat);
  const finalLon = Number(lon);
  const [tahun, bulan] = String(tanggal).split("-").map(Number);

  const info = db
    .prepare(
      `INSERT INTO kejadian_kebakaran (
        tanggal, tahun, bulan, kecamatan, kelurahan, alamat, lat, lon,
        penyebab, objek_terdampak, korban_jiwa, kerugian_juta, sumber_tipe, sumber_judul, sumber_url, petugas_input
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      String(tanggal),
      tahun,
      bulan,
      norm.displayName,
      String(kelurahan),
      String(alamat),
      finalLat,
      finalLon,
      String(penyebab),
      String(objek_terdampak),
      Number(korban_jiwa || 0),
      Number(kerugian_juta || 0),
      String(sumber_tipe),
      String(sumber_judul),
      String(sumber_url),
      String(petugas_input),
    );

  const created = db.prepare("SELECT * FROM kejadian_kebakaran WHERE id = ?").get(info.lastInsertRowid);
  res.status(201).json(created);
});

router.post("/import", requireAdmin, upload.single("file"), (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: "File CSV wajib diunggah." });
    return;
  }

  try {
    const db = getDb();
    const rows = parse(req.file.buffer.toString("utf-8"), {
      columns: true,
      skip_empty_lines: true,
      trim: true,
    }) as Record<string, string>[];

    const stmt = db.prepare(`
      INSERT INTO kejadian_kebakaran (
        tanggal, tahun, bulan, kecamatan, kelurahan, alamat, lat, lon,
        penyebab, objek_terdampak, korban_jiwa, kerugian_juta, sumber_tipe, sumber_judul, sumber_url, petugas_input
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    let inserted = 0;
    const errors: string[] = [];

    db.exec("BEGIN TRANSACTION;");
    try {
      rows.forEach((r, idx) => {
        const line = idx + 2;
        const tgl = (r.tanggal || "").trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(tgl)) {
          errors.push(`Baris ${line}: format tanggal tidak valid ('${tgl}', harus YYYY-MM-DD).`);
          return;
        }
        const norm = normalizeKecamatan(r.kecamatan);
        if (!norm) {
          errors.push(`Baris ${line}: kecamatan '${r.kecamatan}' tidak dikenali.`);
          return;
        }
        const hasCoord = r.lat && r.lon && Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lon));
        if (!hasCoord) {
          errors.push(`Baris ${line}: koordinat lat dan lon wajib diisi dengan angka valid.`);
          return;
        }
        const check = validatePointInBandarLampung(Number(r.lat), Number(r.lon));
        if (!check.valid) {
          errors.push(`Baris ${line}: koordinat (${r.lat}, ${r.lon}) berada di luar batas Kota Bandar Lampung.`);
          return;
        }
        const finalLat = Number(r.lat);
        const finalLon = Number(r.lon);
        const [tahun, bulan] = tgl.split("-").map(Number);

        stmt.run(
          tgl,
          tahun,
          bulan,
          norm.displayName,
          r.kelurahan || "",
          r.alamat || "",
          finalLat,
          finalLon,
          r.penyebab || "Lain-Lain",
          r.objek_terdampak || "Lainnya",
          Number(r.korban_jiwa || 0),
          Number(r.kerugian_juta || 0),
          r.sumber_tipe || "DAMKAR",
          r.sumber_judul || "",
          r.sumber_url || "",
          r.petugas_input || "Import CSV",
        );
        inserted++;
      });
      db.exec("COMMIT;");
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }

    res.json({ inserted, skipped: errors.length, errors });
  } catch (err) {
    res.status(400).json({ error: `Gagal mengimpor CSV: ${(err as Error).message}` });
  }
});

router.delete("/:id", requireAdmin, (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const info = db.prepare("DELETE FROM kejadian_kebakaran WHERE id = ?").run(id);
  if (info.changes === 0) {
    res.status(404).json({ error: "Data kejadian tidak ditemukan." });
    return;
  }
  res.json({ deleted: true, id });
});

export default router;
