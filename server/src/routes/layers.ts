import { Router } from "express";
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import * as turf from "@turf/turf";
import { PROCESSED_DIR, getPool } from "../db/database.js";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { invalidateBoundaryCache } from "../services/boundaryValidator.js";
import { getStaticContextLayer, invalidateCoverageCache } from "../services/roadNetworkService.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { normalizeKecamatan } from "../utils/kecamatanNormalizer.js";
import type { KecamatanRecord } from "../types.js";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

let cachedKotaBoundary: GeoJSON.FeatureCollection | null = null;

async function buildKotaBoundary(forceReunion = false): Promise<GeoJSON.FeatureCollection> {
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

  const pool = getPool();
  const { rows: kecRows } = await pool.query<{ geometry_json: string }>("SELECT geometry_json FROM kecamatan");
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

router.get(
  "/kecamatan",
  asyncHandler(async (req, res) => {
    const pool = getPool();
    const { tahun, bulan, penyebab, sumber } = req.query;

    const where: string[] = [];
    const params: (string | number)[] = [];

    if (tahun && tahun !== "all") {
      params.push(Number(tahun));
      where.push(`tahun = $${params.length}`);
    }
    if (bulan && bulan !== "all") {
      params.push(Number(bulan));
      where.push(`bulan = $${params.length}`);
    }
    if (penyebab && penyebab !== "all") {
      params.push(String(penyebab));
      where.push(`penyebab = $${params.length}`);
    }
    if (sumber && sumber !== "all") {
      params.push(String(sumber));
      where.push(`sumber_tipe = $${params.length}`);
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const aggResult = await pool.query<{
      kecamatan: string;
      jumlah_kasus: number;
      total_korban: number;
      total_kerugian_juta: number;
    }>(
      `SELECT kecamatan, COUNT(*)::int AS jumlah_kasus, COALESCE(SUM(korban_jiwa), 0)::int AS total_korban, COALESCE(SUM(kerugian_juta), 0)::float AS total_kerugian_juta
       FROM kejadian_kebakaran ${whereClause}
       GROUP BY kecamatan`,
      params,
    );

    const aggMap = new Map<string, { jumlah_kasus: number; total_korban: number; total_kerugian_juta: number }>();
    for (const row of aggResult.rows) {
      const norm = normalizeKecamatan(row.kecamatan);
      const key = norm ? norm.displayName : row.kecamatan;
      const prev = aggMap.get(key) ?? { jumlah_kasus: 0, total_korban: 0, total_kerugian_juta: 0 };
      aggMap.set(key, {
        jumlah_kasus: prev.jumlah_kasus + Number(row.jumlah_kasus),
        total_korban: prev.total_korban + Number(row.total_korban || 0),
        total_kerugian_juta: prev.total_kerugian_juta + Number(row.total_kerugian_juta || 0),
      });
    }

    const { rows: kecRows } = await pool.query<KecamatanRecord>("SELECT * FROM kecamatan ORDER BY nama_kecamatan");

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
  }),
);

router.get(
  "/kota",
  asyncHandler(async (_req, res) => {
    res.json(await buildKotaBoundary(false));
  }),
);

router.get("/jalan", (_req, res) => {
  res.redirect(302, "/data/jalan_bandar_lampung.geojson");
});

router.get("/pemukiman", (_req, res) => {
  res.redirect(302, "/data/pemukiman_bandar_lampung.geojson");
});

router.get(
  "/objek-vital",
  asyncHandler(async (_req, res) => {
    res.json(await getStaticContextLayer("objek-vital"));
  }),
);

/**
 * Dynamic GeoJSON layer update: allows uploading an updated kecamatan GeoJSON from QGIS
 * without changing any application code.
 */
router.post(
  "/kecamatan/upload",
  requireAdmin,
  upload.single("file"),
  asyncHandler(async (req, res) => {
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

      const pool = getPool();
      const client = await pool.connect();
      let count = 0;
      try {
        await client.query("BEGIN");
        await client.query("DELETE FROM kecamatan");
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
          await client.query(
            `INSERT INTO kecamatan (kode_kec, namobj, nama_kecamatan, luas_km2, centroid_lat, centroid_lon, geometry_json)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [kodeKec, namobj, displayName, area, clat, clon, JSON.stringify(truncated.geometry)],
          );
          count++;
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }

      invalidateBoundaryCache();
      invalidateCoverageCache();
      cachedKotaBoundary = null;
      await buildKotaBoundary(true);
      res.json({ message: `Berhasil memperbarui ${count} poligon kecamatan.`, count });
    } catch (err) {
      res.status(400).json({ error: `Gagal memproses GeoJSON: ${(err as Error).message}` });
    }
  }),
);

export default router;
