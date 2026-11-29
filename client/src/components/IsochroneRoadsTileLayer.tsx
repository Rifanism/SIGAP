import { useEffect, useMemo } from "react";
import L from "leaflet";
import { useMap } from "react-leaflet";

interface IsochroneRoadsTileLayerProps {
  data: GeoJSON.FeatureCollection | null | undefined;
  version: number;
}

interface ProjectedBand {
  color: string;
  weight: number;
  opacity: number;
  lines: Float64Array[];
  bboxes: Float64Array;
  // Spatial bucket grid over the band's normalized bounds for O(1) per-tile culling
  gridCols: number;
  gridRows: number;
  gridMinX: number;
  gridMinY: number;
  cellW: number;
  cellH: number;
  buckets: Uint32Array[];
}

const TILE_SIZE = 256;
const GRID_DIM = 48;
const MAX_CACHED_TILES = 96;

function lonToNormX(lon: number): number {
  return (lon + 180) / 360;
}

function latToNormY(lat: number): number {
  const sin = Math.sin((lat * Math.PI) / 180);
  const clamped = Math.max(-0.9999, Math.min(0.9999, sin));
  return 0.5 - Math.log((1 + clamped) / (1 - clamped)) / (4 * Math.PI);
}

function getBandStyle(band: string): { color: string; weight: number; opacity: number } {
  if (band === "0-5 menit") return { color: "#059669", weight: 2.5, opacity: 0.92 };
  if (band === "5-10 menit") return { color: "#2563eb", weight: 1.95, opacity: 0.86 };
  return { color: "#d97706", weight: 1.5, opacity: 0.82 };
}

function buildSpatialBuckets(
  bboxes: Float64Array,
  lineCount: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
) {
  const spanX = Math.max(maxX - minX, 1e-6);
  const spanY = Math.max(maxY - minY, 1e-6);
  const cellW = spanX / GRID_DIM;
  const cellH = spanY / GRID_DIM;
  const tempBuckets: number[][] = Array.from({ length: GRID_DIM * GRID_DIM }, () => []);

  for (let i = 0; i < lineCount; i++) {
    const bOff = i * 4;
    const gx0 = Math.max(0, Math.min(GRID_DIM - 1, Math.floor((bboxes[bOff] - minX) / cellW)));
    const gx1 = Math.max(0, Math.min(GRID_DIM - 1, Math.floor((bboxes[bOff + 2] - minX) / cellW)));
    const gy0 = Math.max(0, Math.min(GRID_DIM - 1, Math.floor((bboxes[bOff + 1] - minY) / cellH)));
    const gy1 = Math.max(0, Math.min(GRID_DIM - 1, Math.floor((bboxes[bOff + 3] - minY) / cellH)));

    for (let gy = gy0; gy <= gy1; gy++) {
      const rowOff = gy * GRID_DIM;
      for (let gx = gx0; gx <= gx1; gx++) {
        tempBuckets[rowOff + gx].push(i);
      }
    }
  }

  return {
    gridCols: GRID_DIM,
    gridRows: GRID_DIM,
    gridMinX: minX,
    gridMinY: minY,
    cellW,
    cellH,
    buckets: tempBuckets.map((arr) => Uint32Array.from(arr)),
  };
}

/**
 * High-performance tiled Canvas renderer for dense road isochrone GeoJSON.
 * Uses normalized Web Mercator pre-projection, spatial bucket culling, zoom-aware
 * pixel vertex decimation, and a bounded LRU canvas tile cache.
 */
export function IsochroneRoadsTileLayer({ data, version }: IsochroneRoadsTileLayerProps) {
  const map = useMap();

  const projectedBands = useMemo<ProjectedBand[]>(() => {
    if (!data || data.features.length === 0) return [];
    const bands: ProjectedBand[] = [];

    for (const feat of data.features) {
      if (!feat.geometry) continue;
      const bandName = String(feat.properties?.band || "");
      const style = getBandStyle(bandName);
      const rawLines: number[][][] =
        feat.geometry.type === "MultiLineString"
          ? feat.geometry.coordinates
          : feat.geometry.type === "LineString"
            ? [feat.geometry.coordinates]
            : [];

      if (rawLines.length === 0) continue;

      const lines: Float64Array[] = [];
      const bboxes = new Float64Array(rawLines.length * 4);
      let lineIdx = 0;
      let bandMinX = Infinity;
      let bandMinY = Infinity;
      let bandMaxX = -Infinity;
      let bandMaxY = -Infinity;

      for (const coords of rawLines) {
        if (coords.length < 2) continue;
        const arr = new Float64Array(coords.length * 2);
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;

        for (let i = 0; i < coords.length; i++) {
          const nx = lonToNormX(coords[i][0]);
          const ny = latToNormY(coords[i][1]);
          arr[i * 2] = nx;
          arr[i * 2 + 1] = ny;
          if (nx < minX) minX = nx;
          if (ny < minY) minY = ny;
          if (nx > maxX) maxX = nx;
          if (ny > maxY) maxY = ny;
        }

        if (minX < bandMinX) bandMinX = minX;
        if (minY < bandMinY) bandMinY = minY;
        if (maxX > bandMaxX) bandMaxX = maxX;
        if (maxY > bandMaxY) bandMaxY = maxY;

        const bOff = lineIdx * 4;
        bboxes[bOff] = minX;
        bboxes[bOff + 1] = minY;
        bboxes[bOff + 2] = maxX;
        bboxes[bOff + 3] = maxY;
        lines.push(arr);
        lineIdx++;
      }

      if (lines.length > 0) {
        const spatial = buildSpatialBuckets(bboxes, lineIdx, bandMinX, bandMinY, bandMaxX, bandMaxY);
        bands.push({ ...style, lines, bboxes, ...spatial });
      }
    }

    return bands;
  }, [data, version]);

  useEffect(() => {
    if (projectedBands.length === 0) return;
    if (!map.getPane("roadsPane")) {
      const pane = map.createPane("roadsPane");
      pane.style.zIndex = "415";
      pane.style.pointerEvents = "none";
    }

    const pixelScale = Math.min(window.devicePixelRatio || 1, 1.5);
    const maxLines = projectedBands.reduce((m, b) => Math.max(m, b.lines.length), 0);
    const seenStamp = new Uint32Array(maxLines);
    let stampCounter = 0;
    const tileCache = new Map<string, HTMLCanvasElement>();

    const RoadTileGrid = L.GridLayer.extend({
      options: {
        tileSize: TILE_SIZE,
        pane: "roadsPane",
        zIndex: 10,
        updateWhenZooming: false,
        updateWhenIdle: true,
        keepBuffer: 1,
      },
      createTile(coords: L.Coords) {
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(TILE_SIZE * pixelScale);
        canvas.height = Math.round(TILE_SIZE * pixelScale);
        canvas.style.width = `${TILE_SIZE}px`;
        canvas.style.height = `${TILE_SIZE}px`;

        const ctx = canvas.getContext("2d");
        if (!ctx) return canvas;

        const cacheKey = `${coords.z}/${coords.x}/${coords.y}`;
        const cached = tileCache.get(cacheKey);
        if (cached) {
          tileCache.delete(cacheKey);
          tileCache.set(cacheKey, cached);
          ctx.drawImage(cached, 0, 0);
          return canvas;
        }

        const numTiles = Math.pow(2, coords.z);
        const invTiles = 1 / numTiles;
        const padNorm = (8 / TILE_SIZE) * invTiles;
        const tileMinX = coords.x * invTiles - padNorm;
        const tileMaxX = (coords.x + 1) * invTiles + padNorm;
        const tileMinY = coords.y * invTiles - padNorm;
        const tileMaxY = (coords.y + 1) * invTiles + padNorm;

        const worldPx = TILE_SIZE * numTiles;
        const ox = coords.x * TILE_SIZE;
        const oy = coords.y * TILE_SIZE;
        // Decimate sub-pixel road vertices at low zooms while keeping intersections & curves clean
        const minStepPxSq = coords.z <= 12 ? 2.25 : coords.z === 13 ? 1.0 : 0;

        ctx.scale(pixelScale, pixelScale);
        ctx.lineCap = coords.z <= 13 ? "butt" : "round";
        ctx.lineJoin = coords.z <= 13 ? "bevel" : "round";

        for (const band of projectedBands) {
          const gx0 = Math.floor((tileMinX - band.gridMinX) / band.cellW);
          const gx1 = Math.floor((tileMaxX - band.gridMinX) / band.cellW);
          const gy0 = Math.floor((tileMinY - band.gridMinY) / band.cellH);
          const gy1 = Math.floor((tileMaxY - band.gridMinY) / band.cellH);

          if (gx1 < 0 || gx0 >= band.gridCols || gy1 < 0 || gy0 >= band.gridRows) {
            continue;
          }

          const c0 = Math.max(0, gx0);
          const c1 = Math.min(band.gridCols - 1, gx1);
          const r0 = Math.max(0, gy0);
          const r1 = Math.min(band.gridRows - 1, gy1);

          stampCounter = (stampCounter + 1) >>> 0;
          if (stampCounter === 0) {
            seenStamp.fill(0);
            stampCounter = 1;
          }
          const stamp = stampCounter;

          ctx.beginPath();
          let hasStroke = false;
          const { lines, bboxes, buckets } = band;

          for (let gy = r0; gy <= r1; gy++) {
            const rowOff = gy * band.gridCols;
            for (let gx = c0; gx <= c1; gx++) {
              const bucket = buckets[rowOff + gx];
              for (let k = 0; k < bucket.length; k++) {
                const i = bucket[k];
                if (seenStamp[i] === stamp) continue;
                seenStamp[i] = stamp;

                const bOff = i * 4;
                if (
                  bboxes[bOff + 2] < tileMinX ||
                  bboxes[bOff] > tileMaxX ||
                  bboxes[bOff + 3] < tileMinY ||
                  bboxes[bOff + 1] > tileMaxY
                ) {
                  continue;
                }

                const arr = lines[i];
                let lastX = arr[0] * worldPx - ox;
                let lastY = arr[1] * worldPx - oy;
                ctx.moveTo(lastX, lastY);

                const lastIdx = arr.length - 2;
                for (let j = 2; j < arr.length; j += 2) {
                  const px = arr[j] * worldPx - ox;
                  const py = arr[j + 1] * worldPx - oy;
                  if (j < lastIdx && minStepPxSq > 0) {
                    const dx = px - lastX;
                    const dy = py - lastY;
                    if (dx * dx + dy * dy < minStepPxSq) continue;
                  }
                  ctx.lineTo(px, py);
                  lastX = px;
                  lastY = py;
                }
                hasStroke = true;
              }
            }
          }

          if (hasStroke) {
            ctx.strokeStyle = band.color;
            ctx.globalAlpha = band.opacity;
            ctx.lineWidth = band.weight;
            ctx.stroke();
          }
        }

        if (tileCache.size >= MAX_CACHED_TILES) {
          const oldest = tileCache.keys().next().value;
          if (oldest) tileCache.delete(oldest);
        }
        tileCache.set(cacheKey, canvas);

        return canvas;
      },
    });

    const layer = new RoadTileGrid();
    layer.addTo(map);
    return () => {
      tileCache.clear();
      if (map.hasLayer(layer)) {
        map.removeLayer(layer);
      }
    };
  }, [map, projectedBands]);

  return null;
}
