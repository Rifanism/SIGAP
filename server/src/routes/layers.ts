import { Router } from "express";
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import * as turf from "@turf/turf";
import { PROCESSED_DIR, getDb } from "../db/database.js";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { invalidateBoundaryCache } from "../services/boundaryValidator.js";
import { getStaticContextLayer, invalidateCoverageCache } from "../services/roadNetworkService.js";
import { normalizeKecamatan } from "../utils/kecamatanNormalizer.js";
import type { KecamatanRecord } from "../types.js";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

let cachedKotaBoundary: GeoJSON.FeatureCollection | null = null;

function buildKotaBoundary(forceReunion = false): GeoJSON.FeatureCollection {
  if (cachedKotaBoundary && !forceReunion) return cachedKotaBoundary;

  const kotaPath = path.join(PROCESSED_DIR, "kota_bandar_lampung.geojson");
  if (!forceReunion && fs.existsSync(kotaPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(kotaPath, "utf-8")) as GeoJSON.FeatureCollection;
      if (raw.features?.length > 0) {
        const simplified = turf.simplify(raw, { tolerance: 0.00006, highQuality: true });
        cachedKotaBoundary = turf.truncate(simplified, { precision: 6, coordinates: 2 });
        return cachedKotaBoundary;
      }
    } catch {
      // fall back to union from DB
    }
  }

  const db = getDb();
  const kecRows = db.prepare("SELECT geometry_json FROM kecamatan").all() as { geometry_json: string }[];
  const feats = kecRows.map((r) => turf.feature(JSON.parse(r.geometry_json) as GeoJSON.Polygon | GeoJSON.MultiPolygon));
  let unioned: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null = null;
  if (feats.length > 0) {
    unioned =
      (turf.union(turf.featureCollection(feats)) as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null) ??
      feats[0];
  }
  const fc: GeoJSON.FeatureCollection = {
    type: "FeatureCollection",
    features: unioned ? [turf.truncate(turf.simplify(unioned, { tolerance: 0.00006, highQuality: true }), { precision: 6 })] : [],
  };
  cachedKotaBoundary = fc;
  return fc;
}

router.get("/kecamatan", (req, res) => {
  const db = getDb();
  const { tahun, bulan, penyebab, sumber } = req.query;

  const where: string[] = [];
  const params: (string | number)[] = [];

  if (tahun && tahun !== "all") {
    where.push("tahun = ?");
    params.push(Number(tahun));
  }
  if (bulan && bulan !== "all") {
    where.push("bulan = ?");
    params.push(Number(bulan));
  }
  if (penyebab && penyebab !== "all") {
    where.push("penyebab = ?");
    params.push(String(penyebab));
  }
  if (sumber && sumber !== "all") {
    where.push("sumber_tipe = ?");
    params.push(String(sumber));
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const aggRows = db
    .prepare(
      `SELECT kecamatan, COUNT(*) AS jumlah_kasus, SUM(korban_jiwa) AS total_korban, SUM(kerugian_juta) AS total_kerugian_juta
       FROM kejadian_kebakaran ${whereClause}
       GROUP BY kecamatan`,
    )
    .all(...params) as {
    kecamatan: string;
    jumlah_kasus: number;
    total_korban: number;
    total_kerugian_juta: number;
  }[];

  const aggMap = new Map<string, { jumlah_kasus: number; total_korban: number; total_kerugian_juta: number }>();
  for (const row of aggRows) {
    const norm = normalizeKecamatan(row.kecamatan);
    const key = norm ? norm.displayName : row.kecamatan;
    const prev = aggMap.get(key) ?? { jumlah_kasus: 0, total_korban: 0, total_kerugian_juta: 0 };
    aggMap.set(key, {
      jumlah_kasus: prev.jumlah_kasus + Number(row.jumlah_kasus),
      total_korban: prev.total_korban + Number(row.total_korban || 0),
      total_kerugian_juta: prev.total_kerugian_juta + Number(row.total_kerugian_juta || 0),
    });
  }

  const kecRows = db.prepare("SELECT * FROM kecamatan ORDER BY nama_kecamatan").all() as unknown as KecamatanRecord[];

  const features = kecRows.map((k) => {
    const stat = aggMap.get(k.nama_kecamatan) ?? { jumlah_kasus: 0, total_korban: 0, total_kerugian_juta: 0 };
    return {
      type: "Feature",
      properties: {
        id: k.id,
        kode_kec: k.kode_kec || "",
        namobj: k.namobj,
        nama_kecamatan: k.nama_kecamatan,
        luas_km2: k.luas_km2,
        centroid_lat: k.centroid_lat,
        centroid_lon: k.centroid_lon,
        jumlah_kasus: stat.jumlah_kasus,
        total_korban: stat.total_korban,
        total_kerugian_juta: Math.round(stat.total_kerugian_juta * 100) / 100,
        kepadatan_kasus_per_km2: k.luas_km2 > 0 ? Math.round((stat.jumlah_kasus / k.luas_km2) * 1000) / 1000 : 0,
      },
      geometry: JSON.parse(k.geometry_json),
    };
  });

  res.json({ type: "FeatureCollection", features });
});

router.get("/kota", (_req, res) => {
  res.json(buildKotaBoundary(false));
});

router.get("/jalan", (_req, res) => {
  res.json(getStaticContextLayer("jalan"));
});

router.get("/pemukiman", (_req, res) => {
  res.json(getStaticContextLayer("pemukiman"));
});

router.get("/objek-vital", (_req, res) => {
  res.json(getStaticContextLayer("objek-vital"));
});

/**
 * Dynamic GeoJSON layer update: allows uploading an updated kecamatan GeoJSON from QGIS
 * without changing any application code.
 */
router.post("/kecamatan/upload", requireAdmin, upload.single("file"), (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: "File GeoJSON wajib diunggah." });
    return;
  }
  try {
    const parsed = JSON.parse(req.file.buffer.toString("utf-8"));
    if (parsed.type !== "FeatureCollection" || !Array.isArray(parsed.features) || parsed.features.length === 0) {
      res.status(400).json({ error: "Format GeoJSON harus berupa FeatureCollection yang memiliki features." });
      return;
    }

    const db = getDb();
    db.exec("BEGIN TRANSACTION;");
    try {
      db.exec("DELETE FROM kecamatan;");
      const stmt = db.prepare(`
        INSERT INTO kecamatan (kode_kec, namobj, nama_kecamatan, luas_km2, centroid_lat, centroid_lon, geometry_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      let count = 0;
      for (const feat of parsed.features) {
        const props = feat.properties ?? {};
        const rawName = String(
          props.kecamatan || props.nama_kecamatan || props.namobj || props.NAMOBJ || props.WADMKC || props.nama || "",
        ).trim();
        if (!rawName || !feat.geometry) continue;
        const norm = normalizeKecamatan(rawName);
        const namobj = norm ? norm.namobj : rawName.toUpperCase();
        const displayName = norm ? norm.displayName : rawName;
        const kodeKec = String(props.kode_kec || "").trim();
        const truncated = turf.truncate(feat, { precision: 6, coordinates: 2 });
        const area = props.luas_km2
          ? Number(props.luas_km2)
          : Math.round((turf.area(truncated) / 1_000_000) * 10000) / 10000;
        const c = turf.centroid(truncated);
        const [clon, clat] = c.geometry.coordinates;
        stmt.run(kodeKec, namobj, displayName, area, clat, clon, JSON.stringify(truncated.geometry));
        count++;
      }
      db.exec("COMMIT;");
      invalidateBoundaryCache();
      invalidateCoverageCache();
      cachedKotaBoundary = null;
      buildKotaBoundary(true);
      res.json({ message: `Berhasil memperbarui ${count} poligon kecamatan.`, count });
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }
  } catch (err) {
    res.status(400).json({ error: `Gagal memproses GeoJSON: ${(err as Error).message}` });
  }
});

export default router;
