import type {
  CoverageAnalysisResponse,
  KejadianKebakaran,
  KecamatanGeoJSON,
  PosDamkar,
  RekapBpsRow,
  SystemConfig,
} from "../types";

export interface SigapSnapshotCache {
  savedAt: number;
  config?: SystemConfig;
  posList?: PosDamkar[];
  bpsRows?: RekapBpsRow[];
  kotaGeo?: GeoJSON.FeatureCollection;
  kecamatanGeo?: KecamatanGeoJSON;
  kejadianList?: KejadianKebakaran[];
  coverage?: CoverageAnalysisResponse;
}

const CACHE_NAME = "sigap-snapshot-v1";
const CACHE_KEY = "/__sigap_snapshot_v1__.json";
const MAX_AGE_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export async function loadSnapshotCache(): Promise<SigapSnapshotCache | null> {
  if (typeof window === "undefined" || !("caches" in window)) return null;
  try {
    const cache = await window.caches.open(CACHE_NAME);
    const res = await cache.match(CACHE_KEY);
    if (!res) return null;
    const data = (await res.json()) as SigapSnapshotCache;
    if (!data || Date.now() - data.savedAt > MAX_AGE_MS) {
      await cache.delete(CACHE_KEY);
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

export async function saveSnapshotCache(partial: Omit<SigapSnapshotCache, "savedAt">): Promise<void> {
  if (typeof window === "undefined" || !("caches" in window)) return;
  try {
    const cache = await window.caches.open(CACHE_NAME);
    const existingRes = await cache.match(CACHE_KEY);
    let prev: Partial<SigapSnapshotCache> = {};
    if (existingRes) {
      try {
        prev = (await existingRes.json()) as SigapSnapshotCache;
      } catch {
        prev = {};
      }
    }
    const merged: SigapSnapshotCache = {
      ...prev,
      ...partial,
      savedAt: Date.now(),
    };
    const response = new Response(JSON.stringify(merged), {
      headers: { "Content-Type": "application/json" },
    });
    await cache.put(CACHE_KEY, response);
  } catch {
    // Ignore CacheStorage quota or private-mode errors
  }
}

export async function clearSnapshotCache(): Promise<void> {
  if (typeof window === "undefined" || !("caches" in window)) return;
  try {
    await window.caches.delete(CACHE_NAME);
  } catch {
    // Ignore
  }
}
