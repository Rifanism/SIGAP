import * as turf from "@turf/turf";
import type { KecamatanGeoJSON } from "../types";

export type PointValidationResult =
  | { valid: true; kecamatan: string; namobj: string }
  | { valid: false; kecamatan: null; namobj: null };

/**
 * Exact point-in-polygon check against Kota Bandar Lampung's 20 kecamatan polygons.
 */
export function findKecamatanAtPoint(
  lat: number,
  lon: number,
  kecamatanGeo: KecamatanGeoJSON | null,
): PointValidationResult {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !kecamatanGeo || kecamatanGeo.features.length === 0) {
    return { valid: false, kecamatan: null, namobj: null };
  }

  const pt = turf.point([lon, lat]);
  for (const feat of kecamatanGeo.features) {
    if (turf.booleanPointInPolygon(pt, feat)) {
      return {
        valid: true,
        kecamatan: feat.properties.nama_kecamatan,
        namobj: feat.properties.namobj,
      };
    }
  }

  return { valid: false, kecamatan: null, namobj: null };
}
