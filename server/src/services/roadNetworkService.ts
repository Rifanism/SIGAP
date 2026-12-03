import fs from "node:fs";
import path from "node:path";
import * as turf from "@turf/turf";
import { PROCESSED_DIR, getPool, getSystemConfig } from "../db/database.js";
import type { KecamatanRecord, SimulationStationInput } from "../types.js";

interface GraphNode {
  id: number;
  lon: number;
  lat: number;
  edges: GraphEdge[];
}

interface GraphEdge {
  to: number;
  distanceKm: number;
  remark: string;
}

interface EdgeRecord {
  u: number;
  v: number;
  distanceKm: number;
  remark: string;
  coords: [number, number][];
  isBridge?: boolean;
}

interface PrebakedNetworkFile {
  version: number;
  kecSig: string;
  remarks: string[];
  nodes: [number, number][];
  edges: [number, number, number, number, number, number, number, number, number][];
  grid: {
    minLon: number;
    minLat: number;
    stepDeg: number;
    cols: number;
    rows: number;
    cellKecIdxBase64: string;
    cellIsSettleBase64: string;
    kecTotalCells: number[];
    totalSettleCells: number;
  };
}

interface SpatialGridMeta {
  minLon: number;
  minLat: number;
  stepDeg: number;
  cols: number;
  rows: number;
  cellKecIdx: Int16Array; // -1 if outside city, else 0..N-1
  cellIsSettle: Uint8Array;
  kecTotalCells: Int32Array;
  totalSettleCells: number;
}

interface CachedKecamatanMeta {
  row: KecamatanRecord;
  feat: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
  bbox: [number, number, number, number];
  areaKm2: number;
}

interface CachedGeometryData {
  nodes: GraphNode[];
  edges: EdgeRecord[];
  kecMeta: CachedKecamatanMeta[];
  grid: SpatialGridMeta;
}

let cachedData: CachedGeometryData | null = null;
let loadingDataPromise: Promise<CachedGeometryData> | null = null;
let bypassPrebakeFile = false;

export function invalidateCoverageCache(): void {
  cachedData = null;
  loadingDataPromise = null;
  bypassPrebakeFile = true;
  roadIsochroneCache.clear();
  bufferMetricsCache.clear();
}

const PREBAKED_FILE = "network_prebaked.json";
const PREBAKE_VERSION = 1;

function computeKecSignature(kecRows: KecamatanRecord[]): string {
  return kecRows
    .map((k) => `${k.namobj}:${Number(k.luas_km2).toFixed(4)}`)
    .sort()
    .join("|");
}

function buildKecMeta(kecRows: KecamatanRecord[]): CachedKecamatanMeta[] {
  return kecRows.map((k) => {
    const f = turf.feature(JSON.parse(k.geometry_json) as GeoJSON.Polygon | GeoJSON.MultiPolygon);
    const bbox = turf.bbox(f) as [number, number, number, number];
    const areaKm2 = k.luas_km2 > 0 ? k.luas_km2 : turf.area(f) / 1_000_000;
    return { row: k, feat: f, bbox, areaKm2 };
  });
}

function quantKey(lon: number, lat: number): string {
  return `${lon.toFixed(4)},${lat.toFixed(4)}`;
}

function haversineKm(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function buildGraphAndGridFromRaw(kecRows: KecamatanRecord[]): CachedGeometryData {
  const roadPath = path.join(PROCESSED_DIR, "jalan_bandar_lampung.geojson");
  const settlePath = path.join(PROCESSED_DIR, "pemukiman_bandar_lampung.geojson");

  const roadCollection: GeoJSON.FeatureCollection = fs.existsSync(roadPath)
    ? JSON.parse(fs.readFileSync(roadPath, "utf-8"))
    : { type: "FeatureCollection", features: [] };

  const settleRaw: GeoJSON.FeatureCollection = fs.existsSync(settlePath)
    ? JSON.parse(fs.readFileSync(settlePath, "utf-8"))
    : { type: "FeatureCollection", features: [] };

  const nodes: GraphNode[] = [];
  const nodeMap = new Map<string, number>();
  const edges: EdgeRecord[] = [];

  const getOrCreateNode = (lon: number, lat: number): number => {
    const key = quantKey(lon, lat);
    const existing = nodeMap.get(key);
    if (existing !== undefined) return existing;
    const id = nodes.length;
    nodes.push({ id, lon, lat, edges: [] });
    nodeMap.set(key, id);
    return id;
  };

  const addLine = (coords: number[][], remark: string) => {
    if (coords.length < 2) return;
    for (let i = 0; i < coords.length - 1; i++) {
      const [lon1, lat1] = coords[i];
      const [lon2, lat2] = coords[i + 1];
      const u = getOrCreateNode(lon1, lat1);
      const v = getOrCreateNode(lon2, lat2);
      if (u === v) continue;
      const distKm = Math.max(haversineKm(lon1, lat1, lon2, lat2), 0.005);
      const segCoords: [number, number][] = [
        [lon1, lat1],
        [lon2, lat2],
      ];
      edges.push({ u, v, distanceKm: distKm, remark, coords: segCoords });
      nodes[u].edges.push({ to: v, distanceKm: distKm, remark });
      nodes[v].edges.push({ to: u, distanceKm: distKm, remark });
    }
  };

  const addGeometry = (geom: GeoJSON.Geometry | null | undefined, remark: string) => {
    if (!geom) return;
    if (geom.type === "LineString") {
      addLine(geom.coordinates, remark);
    } else if (geom.type === "MultiLineString") {
      for (const part of geom.coordinates) {
        addLine(part, remark);
      }
    } else if (geom.type === "GeometryCollection") {
      for (const sub of geom.geometries) {
        addGeometry(sub, remark);
      }
    }
  };

  for (const feat of roadCollection.features) {
    const remark = String(feat.properties?.remark || "Jalan Lain");
    addGeometry(feat.geometry, remark);
  }

  // Bridge tiny 1:50K digitizing endpoint gaps (< 50 m)
  const bucketSize = 0.0005;
  const buckets = new Map<string, number[]>();
  for (const n of nodes) {
    const bkey = `${Math.floor(n.lon / bucketSize)},${Math.floor(n.lat / bucketSize)}`;
    const arr = buckets.get(bkey);
    if (arr) arr.push(n.id);
    else buckets.set(bkey, [n.id]);
  }
  for (const n of nodes) {
    if (n.edges.length > 2) continue;
    const bx = Math.floor(n.lon / bucketSize);
    const by = Math.floor(n.lat / bucketSize);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const candidates = buckets.get(`${bx + dx},${by + dy}`);
        if (!candidates) continue;
        for (const cid of candidates) {
          if (cid <= n.id) continue;
          const m = nodes[cid];
          const d = haversineKm(n.lon, n.lat, m.lon, m.lat);
          if (d > 0 && d <= 0.05) {
            const already = n.edges.some((e) => e.to === cid);
            if (!already) {
              const seg: [number, number][] = [
                [n.lon, n.lat],
                [m.lon, m.lat],
              ];
              edges.push({ u: n.id, v: cid, distanceKm: d, remark: "Jalan Lokal", coords: seg, isBridge: true });
              n.edges.push({ to: cid, distanceKm: d, remark: "Jalan Lokal" });
              m.edges.push({ to: n.id, distanceKm: d, remark: "Jalan Lokal" });
            }
          }
        }
      }
    }
  }

  const settleWithBbox: { feat: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>; bbox: number[] }[] = [];
  for (const feat of settleRaw.features) {
    if (!feat.geometry || (feat.geometry.type !== "Polygon" && feat.geometry.type !== "MultiPolygon")) continue;
    const poly = feat as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
    settleWithBbox.push({ feat: poly, bbox: turf.bbox(poly) });
  }

  const kecMeta = buildKecMeta(kecRows);

  const minLon = 105.14;
  const maxLon = 105.36;
  const minLat = -5.545;
  const maxLat = -5.32;
  const stepDeg = 0.0015; // ~166 m
  const cols = Math.ceil((maxLon - minLon) / stepDeg);
  const rows = Math.ceil((maxLat - minLat) / stepDeg);
  const totalCells = cols * rows;

  const cellKecIdx = new Int16Array(totalCells).fill(-1);
  const cellIsSettle = new Uint8Array(totalCells);
  const kecTotalCells = new Int32Array(kecMeta.length);
  let totalSettleCells = 0;

  for (let r = 0; r < rows; r++) {
    const lat = minLat + (r + 0.5) * stepDeg;
    for (let c = 0; c < cols; c++) {
      const lon = minLon + (c + 0.5) * stepDeg;
      const idx = r * cols + c;
      const pt = turf.point([lon, lat]);

      let kFound = -1;
      for (let ki = 0; ki < kecMeta.length; ki++) {
        const kb = kecMeta[ki].bbox;
        if (lon < kb[0] || lon > kb[2] || lat < kb[1] || lat > kb[3]) continue;
        if (turf.booleanPointInPolygon(pt, kecMeta[ki].feat)) {
          kFound = ki;
          break;
        }
      }
      if (kFound >= 0) {
        cellKecIdx[idx] = kFound;
        kecTotalCells[kFound]++;

        for (const sb of settleWithBbox) {
          if (lon < sb.bbox[0] || lon > sb.bbox[2] || lat < sb.bbox[1] || lat > sb.bbox[3]) continue;
          if (turf.booleanPointInPolygon(pt, sb.feat)) {
            cellIsSettle[idx] = 1;
            totalSettleCells++;
            break;
          }
        }
      }
    }
  }

  return {
    nodes,
    edges,
    kecMeta,
    grid: { minLon, minLat, stepDeg, cols, rows, cellKecIdx, cellIsSettle, kecTotalCells, totalSettleCells },
  };
}

function tryLoadPrebakedData(kecRows: KecamatanRecord[]): CachedGeometryData | null {
  if (bypassPrebakeFile) return null;
  const prebakedPath = path.join(PROCESSED_DIR, PREBAKED_FILE);
  if (!fs.existsSync(prebakedPath)) return null;

  try {
    const raw = JSON.parse(fs.readFileSync(prebakedPath, "utf-8")) as PrebakedNetworkFile;
    if (raw.version !== PREBAKE_VERSION || raw.kecSig !== computeKecSignature(kecRows)) {
      return null;
    }

    const nodes: GraphNode[] = raw.nodes.map(([lon, lat], id) => ({ id, lon, lat, edges: [] }));
    const edges: EdgeRecord[] = new Array(raw.edges.length);

    for (let i = 0; i < raw.edges.length; i++) {
      const [u, v, distanceKm, remarkIdx, lon1, lat1, lon2, lat2, bridgeFlag] = raw.edges[i];
      const remark = raw.remarks[remarkIdx] ?? "Jalan Lain";
      const isBridge = bridgeFlag === 1;
      edges[i] = {
        u,
        v,
        distanceKm,
        remark,
        coords: [
          [lon1, lat1],
          [lon2, lat2],
        ],
        ...(isBridge ? { isBridge: true } : {}),
      };
      nodes[u].edges.push({ to: v, distanceKm, remark });
      nodes[v].edges.push({ to: u, distanceKm, remark });
    }

    const kecBuf = Buffer.from(raw.grid.cellKecIdxBase64, "base64");
    const cellKecIdx = new Int16Array(kecBuf.buffer, kecBuf.byteOffset, kecBuf.byteLength / 2);
    const settleBuf = Buffer.from(raw.grid.cellIsSettleBase64, "base64");
    const cellIsSettle = new Uint8Array(settleBuf.buffer, settleBuf.byteOffset, settleBuf.byteLength);

    return {
      nodes,
      edges,
      kecMeta: buildKecMeta(kecRows),
      grid: {
        minLon: raw.grid.minLon,
        minLat: raw.grid.minLat,
        stepDeg: raw.grid.stepDeg,
        cols: raw.grid.cols,
        rows: raw.grid.rows,
        cellKecIdx,
        cellIsSettle,
        kecTotalCells: Int32Array.from(raw.grid.kecTotalCells),
        totalSettleCells: raw.grid.totalSettleCells,
      },
    };
  } catch {
    return null;
  }
}

export function writePrebakedNetworkFromGeoJSON(): { nodes: number; edges: number; outputPath: string } {
  const kecPath = path.join(PROCESSED_DIR, "kecamatan_bandar_lampung.geojson");
  const geojson = JSON.parse(fs.readFileSync(kecPath, "utf-8"));
  const kecRows: KecamatanRecord[] = (geojson.features as { properties: Record<string, unknown>; geometry: unknown }[])
    .map((f, idx) => ({
      id: Number(f.properties.id || idx + 1),
      kode_kec: String(f.properties.kode_kec || ""),
      namobj: String(f.properties.namobj),
      nama_kecamatan: String(f.properties.nama_kecamatan),
      luas_km2: Number(f.properties.luas_km2),
      centroid_lat: Number(f.properties.centroid_lat),
      centroid_lon: Number(f.properties.centroid_lon),
      geometry_json: JSON.stringify(f.geometry),
    }))
    .sort((a, b) => a.nama_kecamatan.localeCompare(b.nama_kecamatan));

  const built = buildGraphAndGridFromRaw(kecRows);
  const remarks: string[] = [];
  const remarkIndexMap = new Map<string, number>();
  const getRemarkIdx = (r: string): number => {
    const existing = remarkIndexMap.get(r);
    if (existing !== undefined) return existing;
    const idx = remarks.length;
    remarks.push(r);
    remarkIndexMap.set(r, idx);
    return idx;
  };

  const payload: PrebakedNetworkFile = {
    version: PREBAKE_VERSION,
    kecSig: computeKecSignature(kecRows),
    remarks,
    nodes: built.nodes.map((n) => [n.lon, n.lat]),
    edges: built.edges.map((e) => [
      e.u,
      e.v,
      Math.round(e.distanceKm * 1e6) / 1e6,
      getRemarkIdx(e.remark),
      e.coords[0][0],
      e.coords[0][1],
      e.coords[1][0],
      e.coords[1][1],
      e.isBridge ? 1 : 0,
    ]),
    grid: {
      minLon: built.grid.minLon,
      minLat: built.grid.minLat,
      stepDeg: built.grid.stepDeg,
      cols: built.grid.cols,
      rows: built.grid.rows,
      cellKecIdxBase64: Buffer.from(
        built.grid.cellKecIdx.buffer,
        built.grid.cellKecIdx.byteOffset,
        built.grid.cellKecIdx.byteLength,
      ).toString("base64"),
      cellIsSettleBase64: Buffer.from(
        built.grid.cellIsSettle.buffer,
        built.grid.cellIsSettle.byteOffset,
        built.grid.cellIsSettle.byteLength,
      ).toString("base64"),
      kecTotalCells: Array.from(built.grid.kecTotalCells),
      totalSettleCells: built.grid.totalSettleCells,
    },
  };

  const outputPath = path.join(PROCESSED_DIR, PREBAKED_FILE);
  fs.writeFileSync(outputPath, JSON.stringify(payload), "utf-8");
  return { nodes: built.nodes.length, edges: built.edges.length, outputPath };
}

async function loadStaticGeometries(): Promise<CachedGeometryData> {
  if (cachedData) return cachedData;
  if (loadingDataPromise) return loadingDataPromise;

  loadingDataPromise = (async () => {
    const pool = getPool();
    const kecRes = await pool.query<KecamatanRecord>("SELECT * FROM kecamatan ORDER BY nama_kecamatan");
    const kecRows = kecRes.rows;

    const prebaked = tryLoadPrebakedData(kecRows);
    if (prebaked) {
      cachedData = prebaked;
      return cachedData;
    }

    cachedData = buildGraphAndGridFromRaw(kecRows);
    return cachedData;
  })().catch((err) => {
    loadingDataPromise = null;
    throw err;
  });

  return loadingDataPromise;
}

class MinHeap {
  private data: { node: number; cost: number }[] = [];
  push(item: { node: number; cost: number }) {
    this.data.push(item);
    let idx = this.data.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.data[parent].cost <= this.data[idx].cost) break;
      [this.data[parent], this.data[idx]] = [this.data[idx], this.data[parent]];
      idx = parent;
    }
  }
  pop(): { node: number; cost: number } | undefined {
    const top = this.data[0];
    const last = this.data.pop();
    if (this.data.length > 0 && last) {
      this.data[0] = last;
      let idx = 0;
      const len = this.data.length;
      while (true) {
        let smallest = idx;
        const l = 2 * idx + 1;
        const r = 2 * idx + 2;
        if (l < len && this.data[l].cost < this.data[smallest].cost) smallest = l;
        if (r < len && this.data[r].cost < this.data[smallest].cost) smallest = r;
        if (smallest === idx) break;
        [this.data[idx], this.data[smallest]] = [this.data[smallest], this.data[idx]];
        idx = smallest;
      }
    }
    return top;
  }
  get size() {
    return this.data.length;
  }
}

function bboxOverlaps(a: [number, number, number, number], b: [number, number, number, number]): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

function unionFeatures(
  features: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[],
): GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null {
  if (features.length === 0) return null;
  if (features.length === 1) return features[0];
  try {
    return turf.union(turf.featureCollection(features)) as GeoJSON.Feature<
      GeoJSON.Polygon | GeoJSON.MultiPolygon
    > | null;
  } catch {
    let acc = features[0];
    for (let i = 1; i < features.length; i++) {
      try {
        const merged = turf.union(turf.featureCollection([acc, features[i]]));
        if (merged) acc = merged as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
      } catch {
        // skip
      }
    }
    return acc;
  }
}

export async function getStaticContextLayer(name: "jalan" | "pemukiman" | "objek-vital"): Promise<GeoJSON.FeatureCollection> {
  const fileMap = {
    jalan: "jalan_bandar_lampung.geojson",
    pemukiman: "pemukiman_bandar_lampung.geojson",
    "objek-vital": "objek_vital_bandar_lampung.geojson",
  } as const;
  const filePath = path.join(PROCESSED_DIR, fileMap[name]);
  if (!fs.existsSync(filePath)) return { type: "FeatureCollection", features: [] };
  return JSON.parse(fs.readFileSync(filePath, "utf-8")) as GeoJSON.FeatureCollection;
}

export interface CoverageAnalyzeParams {
  stations: SimulationStationInput[];
  bufferKm?: number;
  targetMin?: number;
  speedsKmh?: Record<string, number>;
  includeIsochronePolygon?: boolean;
}

/**
 * Merge consecutive 2-point segments along unbranched road paths without dropping or distorting
 * any vertices, preserving exact QGIS road geometry while cutting segment count.
 */
function stitchExactRoadPolylines(segments: [number, number][][]): [number, number][][] {
  if (segments.length === 0) return [];
  const key = (p: [number, number]) => `${Math.round(p[0] * 1e6)},${Math.round(p[1] * 1e6)}`;
  const adj = new Map<string, { idx: number; rev: boolean }[]>();

  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    const k1 = key(s[0]);
    const k2 = key(s[s.length - 1]);
    let a1 = adj.get(k1);
    if (!a1) {
      a1 = [];
      adj.set(k1, a1);
    }
    a1.push({ idx: i, rev: false });

    let a2 = adj.get(k2);
    if (!a2) {
      a2 = [];
      adj.set(k2, a2);
    }
    a2.push({ idx: i, rev: true });
  }

  const used = new Uint8Array(segments.length);
  const polylines: [number, number][][] = [];

  for (let i = 0; i < segments.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const line: [number, number][] = [...segments[i]];

    // Only extend through degree-2 pass-through vertices so intersections stay clean
    while (true) {
      const list = adj.get(key(line[line.length - 1]));
      if (!list || list.length !== 2) break;
      const next = list.find((x) => !used[x.idx]);
      if (!next) break;
      used[next.idx] = 1;
      const seg = segments[next.idx];
      if (next.rev) {
        for (let j = seg.length - 2; j >= 0; j--) line.push(seg[j]);
      } else {
        for (let j = 1; j < seg.length; j++) line.push(seg[j]);
      }
    }

    polylines.push(line);
  }

  return polylines;
}

interface RoadIsochroneResult {
  isochroneRoads: GeoJSON.FeatureCollection;
  isochronePolygon: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null;
  isochroneCoveragePct: number;
  settlementCoveragePct: number;
  kecIsoMetrics: {
    namobj: string;
    isochrone_pct: number;
    blind_spot_pct: number;
    nearest_pos: string;
    nearest_dist_km: number;
  }[];
}

interface BufferResult {
  bufferUnion: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null;
  totalCityAreaKm2: number;
  bufferCoveragePct: number;
  kecamatanBuffer: {
    namobj: string;
    nama_kecamatan: string;
    luas_km2: number;
    buffer_pct: number;
  }[];
}

const roadIsochroneCache = new Map<string, RoadIsochroneResult>();
const bufferMetricsCache = new Map<string, BufferResult>();

function computeBufferGeoAndMetrics(
  stations: SimulationStationInput[],
  bufferKm: number,
  kecMeta: CachedKecamatanMeta[],
): BufferResult {
  const cacheKey = JSON.stringify({
    s: stations.map((st) => [Number(st.lat.toFixed(6)), Number(st.lon.toFixed(6))]),
    b: bufferKm,
  });
  const cached = bufferMetricsCache.get(cacheKey);
  if (cached) {
    bufferMetricsCache.delete(cacheKey);
    bufferMetricsCache.set(cacheKey, cached);
    return cached;
  }

  const bufferFeatures: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[] = [];
  for (const st of stations) {
    const pt = turf.point([st.lon, st.lat], { nama_pos: st.nama_pos, is_simulasi: Boolean(st.is_simulasi) });
    const buf = turf.buffer(pt, bufferKm, { units: "kilometers", steps: 28 });
    if (buf) bufferFeatures.push(buf as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>);
  }
  const bufferUnion = unionFeatures(bufferFeatures);
  const bufBbox = bufferUnion ? (turf.bbox(bufferUnion) as [number, number, number, number]) : null;

  let totalCityAreaKm2 = 0;
  let totalBufCoveredKm2 = 0;
  const kecamatanBuffer = kecMeta.map((km) => {
    const kecAreaKm2 = km.areaKm2;
    totalCityAreaKm2 += kecAreaKm2;

    let bufAreaKm2 = 0;
    if (bufferUnion && bufBbox && bboxOverlaps(km.bbox, bufBbox)) {
      try {
        const inter = turf.intersect(turf.featureCollection([km.feat, bufferUnion]));
        if (inter) bufAreaKm2 = turf.area(inter) / 1_000_000;
      } catch {
        bufAreaKm2 = 0;
      }
    }
    totalBufCoveredKm2 += Math.min(bufAreaKm2, kecAreaKm2);

    return {
      namobj: km.row.namobj,
      nama_kecamatan: km.row.nama_kecamatan,
      luas_km2: Math.round(kecAreaKm2 * 100) / 100,
      buffer_pct: Math.min(100, Math.round((bufAreaKm2 / kecAreaKm2) * 1000) / 10),
    };
  });

  const bufferCoveragePct =
    totalCityAreaKm2 > 0 ? Math.round((totalBufCoveredKm2 / totalCityAreaKm2) * 1000) / 10 : 0;

  const result: BufferResult = {
    bufferUnion,
    totalCityAreaKm2: Math.round(totalCityAreaKm2 * 100) / 100,
    bufferCoveragePct,
    kecamatanBuffer,
  };

  if (bufferMetricsCache.size >= 16) {
    const oldest = bufferMetricsCache.keys().next().value;
    if (oldest) bufferMetricsCache.delete(oldest);
  }
  bufferMetricsCache.set(cacheKey, result);
  return result;
}

function computeRoadIsochroneCached(
  stations: SimulationStationInput[],
  targetMin: number,
  speedsKmh: Record<string, number>,
  corridorKm: number,
  includeIsochronePolygon: boolean,
  data: CachedGeometryData,
): RoadIsochroneResult {
  const cacheKey = JSON.stringify({
    s: stations.map((st) => [st.nama_pos, Number(st.lat.toFixed(6)), Number(st.lon.toFixed(6))]),
    t: targetMin,
    c: corridorKm,
    sp: speedsKmh,
    p: includeIsochronePolygon,
  });
  const cached = roadIsochroneCache.get(cacheKey);
  if (cached) {
    roadIsochroneCache.delete(cacheKey);
    roadIsochroneCache.set(cacheKey, cached);
    return cached;
  }

  const { nodes, edges, kecMeta, grid } = data;
  const maxTrackMin = Math.max(targetMin, 15);

  const distMin = new Float64Array(nodes.length).fill(Infinity);
  const nearestStationIdx = new Int32Array(nodes.length).fill(-1);
  const heap = new MinHeap();

  stations.forEach((st, sIdx) => {
    let closestId = -1;
    let closestKm = Infinity;
    let seededCount = 0;

    for (let i = 0; i < nodes.length; i++) {
      const dKm = haversineKm(st.lon, st.lat, nodes[i].lon, nodes[i].lat);
      if (dKm < closestKm) {
        closestKm = dKm;
        closestId = i;
      }
      if (dKm <= 0.35) {
        const entryMin = (dKm / 25) * 60;
        if (entryMin < distMin[i]) {
          distMin[i] = entryMin;
          nearestStationIdx[i] = sIdx;
          heap.push({ node: i, cost: entryMin });
        }
        seededCount++;
      }
    }

    if (seededCount === 0 && closestId >= 0) {
      const entryMin = (closestKm / 25) * 60;
      if (entryMin < distMin[closestId]) {
        distMin[closestId] = entryMin;
        nearestStationIdx[closestId] = sIdx;
        heap.push({ node: closestId, cost: entryMin });
      }
    }
  });

  while (heap.size > 0) {
    const curr = heap.pop()!;
    if (curr.cost > distMin[curr.node] || curr.cost > maxTrackMin) continue;
    const node = nodes[curr.node];
    for (const e of node.edges) {
      const speed = speedsKmh[e.remark] ?? speedsKmh["Jalan Lain"] ?? 20;
      const travelMin = (e.distanceKm / Math.max(speed, 5)) * 60;
      const nextCost = curr.cost + travelMin;
      if (nextCost <= maxTrackMin && nextCost < distMin[e.to]) {
        distMin[e.to] = nextCost;
        nearestStationIdx[e.to] = nearestStationIdx[curr.node];
        heap.push({ node: e.to, cost: nextCost });
      }
    }
  }

  const bandBuckets: Record<"fast" | "medium" | "outer", [number, number][][]> = {
    fast: [],
    medium: [],
    outer: [],
  };
  const gridCovered = new Uint8Array(grid.cols * grid.rows);
  const cellRadius = Math.max(1, Math.round(corridorKm / 0.166));

  const markPointOnGrid = (lon: number, lat: number) => {
    const cx = Math.floor((lon - grid.minLon) / grid.stepDeg);
    const cy = Math.floor((lat - grid.minLat) / grid.stepDeg);
    for (let dy = -cellRadius; dy <= cellRadius; dy++) {
      const ry = cy + dy;
      if (ry < 0 || ry >= grid.rows) continue;
      for (let dx = -cellRadius; dx <= cellRadius; dx++) {
        if (dx * dx + dy * dy > cellRadius * cellRadius + 1) continue;
        const rx = cx + dx;
        if (rx < 0 || rx >= grid.cols) continue;
        gridCovered[ry * grid.cols + rx] = 1;
      }
    }
  };

  for (const edge of edges) {
    const tMin = Math.min(distMin[edge.u], distMin[edge.v]);
    if (!Number.isFinite(tMin) || tMin > maxTrackMin) continue;
    if (!edge.isBridge) {
      if (tMin <= 5) bandBuckets.fast.push(edge.coords);
      else if (tMin <= 10) bandBuckets.medium.push(edge.coords);
      else bandBuckets.outer.push(edge.coords);
    }

    if (tMin <= targetMin) {
      const [p1, p2] = edge.coords;
      markPointOnGrid(p1[0], p1[1]);
      markPointOnGrid((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2);
      markPointOnGrid(p2[0], p2[1]);
    }
  }

  const stitchedOuter = stitchExactRoadPolylines(bandBuckets.outer);
  const stitchedMedium = stitchExactRoadPolylines(bandBuckets.medium);
  const stitchedFast = stitchExactRoadPolylines(bandBuckets.fast);

  const isochroneRoads: GeoJSON.FeatureCollection = turf.truncate(
    {
      type: "FeatureCollection",
      features: [
        ...(stitchedOuter.length
          ? [
              {
                type: "Feature" as const,
                properties: { band: "10-15 menit", label: "> 10 - 15 menit" },
                geometry: { type: "MultiLineString" as const, coordinates: stitchedOuter },
              },
            ]
          : []),
        ...(stitchedMedium.length
          ? [
              {
                type: "Feature" as const,
                properties: { band: "5-10 menit", label: "5 - 10 menit" },
                geometry: { type: "MultiLineString" as const, coordinates: stitchedMedium },
              },
            ]
          : []),
        ...(stitchedFast.length
          ? [
              {
                type: "Feature" as const,
                properties: { band: "0-5 menit", label: "≤ 5 menit" },
                geometry: { type: "MultiLineString" as const, coordinates: stitchedFast },
              },
            ]
          : []),
      ],
    },
    { precision: 5, coordinates: 2, mutate: true },
  );

  let isochronePolygon: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null = null;
  if (includeIsochronePolygon) {
    const stationPts = stations.map(() => new Map<string, [number, number]>());
    for (let i = 0; i < nodes.length; i++) {
      const sIdx = nearestStationIdx[i];
      if (sIdx >= 0 && distMin[i] <= targetMin) {
        const key = `${nodes[i].lon.toFixed(3)},${nodes[i].lat.toFixed(3)}`;
        if (!stationPts[sIdx].has(key)) {
          stationPts[sIdx].set(key, [nodes[i].lon, nodes[i].lat]);
        }
      }
    }
    const isoHulls: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[] = [];
    for (let sIdx = 0; sIdx < stationPts.length; sIdx++) {
      const coords = Array.from(stationPts[sIdx].values());
      if (coords.length === 0) continue;
      if (coords.length < 4) {
        const b = turf.buffer(turf.point([stations[sIdx].lon, stations[sIdx].lat]), 0.35, {
          units: "kilometers",
          steps: 12,
        });
        if (b) isoHulls.push(b as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>);
        continue;
      }
      const fc = turf.featureCollection(coords.map((c) => turf.point(c)));
      const hull = turf.concave(fc, { maxEdge: 1.0, units: "kilometers" }) ?? turf.convex(fc);
      if (hull) isoHulls.push(hull as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>);
    }
    isochronePolygon = unionFeatures(isoHulls);
  }

  const kecCoveredCells = new Int32Array(kecMeta.length);
  let totalCityCells = 0;
  let totalIsoCoveredCells = 0;
  let coveredSettleCells = 0;

  for (let idx = 0; idx < gridCovered.length; idx++) {
    const kIdx = grid.cellKecIdx[idx];
    if (kIdx < 0) continue;
    totalCityCells++;
    if (gridCovered[idx]) {
      kecCoveredCells[kIdx]++;
      totalIsoCoveredCells++;
      if (grid.cellIsSettle[idx]) coveredSettleCells++;
    }
  }

  const kecIsoMetrics = kecMeta.map((km, kIdx) => {
    const k = km.row;
    const totalKC = grid.kecTotalCells[kIdx] || 1;
    const isochronePct = Math.min(100, Math.round((kecCoveredCells[kIdx] / totalKC) * 1000) / 10);

    let nearestPos = "-";
    let nearestDistKm = 0;
    if (stations.length > 0) {
      let minD = Infinity;
      for (const st of stations) {
        const d = haversineKm(k.centroid_lon, k.centroid_lat, st.lon, st.lat);
        if (d < minD) {
          minD = d;
          nearestPos = st.nama_pos;
        }
      }
      nearestDistKm = Math.round(minD * 100) / 100;
    }

    return {
      namobj: k.namobj,
      isochrone_pct: isochronePct,
      blind_spot_pct: Math.round((100 - isochronePct) * 10) / 10,
      nearest_pos: nearestPos,
      nearest_dist_km: nearestDistKm,
    };
  });

  const result: RoadIsochroneResult = {
    isochroneRoads,
    isochronePolygon,
    isochroneCoveragePct: totalCityCells > 0 ? Math.round((totalIsoCoveredCells / totalCityCells) * 1000) / 10 : 0,
    settlementCoveragePct:
      grid.totalSettleCells > 0 ? Math.round((coveredSettleCells / grid.totalSettleCells) * 1000) / 10 : 0,
    kecIsoMetrics,
  };

  if (roadIsochroneCache.size >= 6) {
    const oldest = roadIsochroneCache.keys().next().value;
    if (oldest) roadIsochroneCache.delete(oldest);
  }
  roadIsochroneCache.set(cacheKey, result);
  return result;
}

export async function analyzeBufferOnly(params: { stations: SimulationStationInput[]; bufferKm?: number }) {
  const config = await getSystemConfig();
  const bufferKm = params.bufferKm ?? config.coverage.activeBufferKm;
  const { kecMeta } = await loadStaticGeometries();
  const stations = params.stations.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon));
  const buf = computeBufferGeoAndMetrics(stations, bufferKm, kecMeta);

  return {
    bufferKm,
    buffer_coverage_pct: buf.bufferCoveragePct,
    kecamatan_buffer: buf.kecamatanBuffer.map((k) => ({
      namobj: k.namobj,
      nama_kecamatan: k.nama_kecamatan,
      buffer_pct: k.buffer_pct,
    })),
  };
}

export async function analyzeCoverage(params: CoverageAnalyzeParams) {
  const config = await getSystemConfig();
  const bufferKm = params.bufferKm ?? config.coverage.activeBufferKm;
  const targetMin = params.targetMin ?? config.coverage.activeTargetMin;
  const speedsKmh = { ...config.coverage.speedsKmh, ...(params.speedsKmh ?? {}) };
  const corridorKm = (config.coverage.roadCorridorMeters || 250) / 1000;

  const data = await loadStaticGeometries();
  const stations = params.stations.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon));

  const buf = computeBufferGeoAndMetrics(stations, bufferKm, data.kecMeta);
  const iso = computeRoadIsochroneCached(
    stations,
    targetMin,
    speedsKmh,
    corridorKm,
    Boolean(params.includeIsochronePolygon),
    data,
  );

  const kecCoverage = buf.kecamatanBuffer.map((kb, idx) => {
    const ki = iso.kecIsoMetrics[idx];
    return {
      namobj: kb.namobj,
      nama_kecamatan: kb.nama_kecamatan,
      luas_km2: kb.luas_km2,
      buffer_pct: kb.buffer_pct,
      isochrone_pct: ki.isochrone_pct,
      blind_spot_pct: ki.blind_spot_pct,
      nearest_pos: ki.nearest_pos,
      nearest_dist_km: ki.nearest_dist_km,
    };
  });

  return {
    params: { bufferKm, targetMin, speedsKmh },
    summary: {
      station_count: stations.length,
      simulation_count: stations.filter((s) => s.is_simulasi).length,
      city_area_km2: buf.totalCityAreaKm2,
      buffer_coverage_pct: buf.bufferCoveragePct,
      isochrone_coverage_pct: iso.isochroneCoveragePct,
      settlement_coverage_pct: iso.settlementCoveragePct,
    },
    buffer_geojson: buf.bufferUnion
      ? { type: "FeatureCollection", features: [buf.bufferUnion] }
      : { type: "FeatureCollection", features: [] },
    isochrone_polygon_geojson: iso.isochronePolygon
      ? { type: "FeatureCollection", features: [iso.isochronePolygon] }
      : { type: "FeatureCollection", features: [] },
    isochrone_roads_geojson: iso.isochroneRoads,
    kecamatan_coverage: kecCoverage,
  };
}
