import * as turf from "@turf/turf";
import { getPool } from "../db/database.js";
import type { KecamatanRecord } from "../types.js";

interface CachedKecPolygon {
  namobj: string;
  nama_kecamatan: string;
  bbox: [number, number, number, number];
  feature: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
}

let cachedPolygons: CachedKecPolygon[] | null = null;

export function invalidateBoundaryCache(): void {
  cachedPolygons = null;
}

async function getPolygons(): Promise<CachedKecPolygon[]> {
  if (cachedPolygons) return cachedPolygons;
  const pool = getPool();
  const { rows } = await pool.query<KecamatanRecord>("SELECT * FROM kecamatan");
  cachedPolygons = rows.map((row) => {
    const geom = JSON.parse(row.geometry_json) as GeoJSON.Polygon | GeoJSON.MultiPolygon;
    const feature = turf.feature(geom);
    return {
      namobj: row.namobj,
      nama_kecamatan: row.nama_kecamatan,
      bbox: turf.bbox(feature) as [number, number, number, number],
      feature,
    };
  });
  return cachedPolygons;
}

export async function validatePointInBandarLampung(
  lat: number,
  lon: number,
): Promise<{ valid: true; namobj: string; nama_kecamatan: string } | { valid: false }> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { valid: false };
  }
  const pt = turf.point([lon, lat]);
  const polygons = await getPolygons();

  for (const poly of polygons) {
    const [minX, minY, maxX, maxY] = poly.bbox;
    if (lon < minX || lon > maxX || lat < minY || lat > maxY) continue;
    if (turf.booleanPointInPolygon(pt, poly.feature)) {
      return {
        valid: true,
        namobj: poly.namobj,
        nama_kecamatan: poly.nama_kecamatan,
      };
    }
  }

  return { valid: false };
}
