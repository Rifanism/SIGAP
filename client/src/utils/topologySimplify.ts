type Pos = [number, number];

function posKey(p: Pos): string {
  return `${Math.round(p[0] * 1_000_000)},${Math.round(p[1] * 1_000_000)}`;
}

function perpDistSq(p: Pos, a: Pos, b: Pos): number {
  let x = a[0];
  let y = a[1];
  const dx = b[0] - x;
  const dy = b[1] - y;

  if (dx !== 0 || dy !== 0) {
    const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      x = b[0];
      y = b[1];
    } else if (t > 0) {
      x += dx * t;
      y += dy * t;
    }
  }

  const ex = p[0] - x;
  const ey = p[1] - y;
  return ex * ex + ey * ey;
}

function simplifyArcDP(pts: Pos[], tolSq: number): Pos[] {
  const n = pts.length;
  if (n <= 2) return pts;

  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;

  const stack: number[] = [0, n - 1];
  while (stack.length > 0) {
    const end = stack.pop()!;
    const start = stack.pop()!;
    let maxDistSq = 0;
    let index = -1;

    for (let i = start + 1; i < end; i++) {
      const dSq = perpDistSq(pts[i], pts[start], pts[end]);
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        index = i;
      }
    }

    if (maxDistSq > tolSq && index !== -1) {
      keep[index] = 1;
      if (index - start > 1) stack.push(start, index);
      if (end - index > 1) stack.push(index, end);
    }
  }

  const out: Pos[] = [];
  for (let i = 0; i < n; i++) {
    if (keep[i]) out.push(pts[i]);
  }
  return out;
}

function normalizeRing(raw: number[][]): Pos[] {
  const out: Pos[] = [];
  for (const pt of raw) {
    const lon = pt[0];
    const lat = pt[1];
    if (out.length === 0 || posKey(out[out.length - 1]) !== posKey([lon, lat])) {
      out.push([lon, lat]);
    }
  }
  if (out.length > 1 && posKey(out[0]) === posKey(out[out.length - 1])) {
    out.pop();
  }
  return out;
}

function pairSig(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function hashArc(arc: Pos[]): string {
  let h1 = 2166136261 >>> 0;
  for (let i = 0; i < arc.length; i++) {
    const x = Math.round(arc[i][0] * 1_000_000);
    const y = Math.round(arc[i][1] * 1_000_000);
    h1 ^= x;
    h1 = Math.imul(h1, 16777619);
    h1 ^= y;
    h1 = Math.imul(h1, 16777619);
  }
  return `${posKey(arc[0])}>${posKey(arc[arc.length - 1])}:${arc.length}:${h1 >>> 0}`;
}

function canonicalArcId(arc: Pos[]): { id: string; reversed: boolean } {
  const n = arc.length;
  for (let i = 0; i < n; i++) {
    const ka = posKey(arc[i]);
    const kb = posKey(arc[n - 1 - i]);
    if (ka !== kb) {
      const forward = ka < kb;
      const ordered = forward ? arc : [...arc].reverse();
      return {
        id: hashArc(ordered),
        reversed: !forward,
      };
    }
  }
  return { id: hashArc(arc), reversed: false };
}

/**
 * Topology-preserving Douglas-Peucker simplification for polygon collections.
 * Shared borders between adjacent polygons are simplified via identical canonical arcs,
 * cutting vertex count drastically while keeping 0 hairline gaps along neighbors.
 */
export function simplifyPolygonTopology<T extends GeoJSON.GeoJsonProperties>(
  fc: GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, T> | null,
  toleranceDeg = 0.00006,
): GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, T> | null {
  if (!fc || fc.features.length === 0) return fc;

  // 1. Collect clean open rings (last point != first point)
  const allRings: Pos[][] = [];
  const ringLocations: { featIdx: number; polyIdx: number; ringIdx: number; globalIdx: number }[] = [];

  fc.features.forEach((feat, featIdx) => {
    const g = feat.geometry;
    if (!g) return;
    if (g.type === "Polygon") {
      g.coordinates.forEach((ring, ringIdx) => {
        const clean = normalizeRing(ring);
        const globalIdx = allRings.length;
        allRings.push(clean);
        ringLocations.push({ featIdx, polyIdx: 0, ringIdx, globalIdx });
      });
    } else if (g.type === "MultiPolygon") {
      g.coordinates.forEach((poly, polyIdx) => {
        poly.forEach((ring, ringIdx) => {
          const clean = normalizeRing(ring);
          const globalIdx = allRings.length;
          allRings.push(clean);
          ringLocations.push({ featIdx, polyIdx, ringIdx, globalIdx });
        });
      });
    }
  });

  // 2. Detect topological junction vertices (where neighbor pairs diverge or ring count changes)
  const vertexNeighborSig = new Map<string, string>();
  const junctions = new Set<string>();

  for (const ring of allRings) {
    const n = ring.length;
    if (n < 3) continue;
    for (let i = 0; i < n; i++) {
      const prevKey = posKey(ring[(i - 1 + n) % n]);
      const currKey = posKey(ring[i]);
      const nextKey = posKey(ring[(i + 1) % n]);
      const sig = pairSig(prevKey, nextKey);
      const existing = vertexNeighborSig.get(currKey);
      if (existing === undefined) {
        vertexNeighborSig.set(currKey, sig);
      } else if (existing !== sig) {
        junctions.add(currKey);
      }
    }
  }

  // 3. Simplify each canonical arc once
  const tolSq = toleranceDeg * toleranceDeg;
  const arcCache = new Map<string, Pos[]>();

  const simplifyRing = (ring: Pos[]): number[][] => {
    const n = ring.length;
    if (n <= 4) {
      return n >= 3 ? [...ring, ring[0]] : [];
    }

    const jIdx: number[] = [];
    for (let i = 0; i < n; i++) {
      if (junctions.has(posKey(ring[i]))) {
        jIdx.push(i);
      }
    }

    // Isolated ring (coast/island or single boundary): anchor 2 antipodal points so ring stays valid
    if (jIdx.length < 2) {
      const a = jIdx.length === 1 ? jIdx[0] : 0;
      const b = (a + Math.floor(n / 2)) % n;
      jIdx.length = 0;
      jIdx.push(Math.min(a, b), Math.max(a, b));
    }

    const outPts: Pos[] = [];
    for (let k = 0; k < jIdx.length; k++) {
      const start = jIdx[k];
      const end = jIdx[(k + 1) % jIdx.length];
      const arc: Pos[] = [];
      let idx = start;
      while (true) {
        arc.push(ring[idx]);
        if (idx === end) break;
        idx = (idx + 1) % n;
      }

      const { id, reversed } = canonicalArcId(arc);
      let simp = arcCache.get(id);
      if (!simp) {
        const canonical = reversed ? [...arc].reverse() : arc;
        simp = simplifyArcDP(canonical, tolSq);
        arcCache.set(id, simp);
      }

      const oriented = reversed ? [...simp].reverse() : simp;
      const startPush = outPts.length === 0 ? 0 : 1;
      for (let m = startPush; m < oriented.length; m++) {
        outPts.push(oriented[m]);
      }
    }

    // Remove duplicate closure point if already added and ensure closed ring >= 4 coords
    if (outPts.length > 1 && posKey(outPts[0]) === posKey(outPts[outPts.length - 1])) {
      outPts.pop();
    }
    if (outPts.length < 3) {
      return [...ring, ring[0]];
    }
    return [...outPts, outPts[0]];
  };

  const simplifiedRings = allRings.map(simplifyRing);

  // 4. Rebuild FeatureCollection preserving all feature properties
  const rebuilt = fc.features.map((f) => ({
    ...f,
    geometry:
      f.geometry.type === "Polygon"
        ? { type: "Polygon" as const, coordinates: f.geometry.coordinates.map(() => [] as number[][]) }
        : {
            type: "MultiPolygon" as const,
            coordinates: f.geometry.coordinates.map((poly) => poly.map(() => [] as number[][])),
          },
  }));

  for (const loc of ringLocations) {
    const targetFeat = rebuilt[loc.featIdx];
    const ringCoords = simplifiedRings[loc.globalIdx];
    if (targetFeat.geometry.type === "Polygon") {
      targetFeat.geometry.coordinates[loc.ringIdx] = ringCoords;
    } else {
      targetFeat.geometry.coordinates[loc.polyIdx][loc.ringIdx] = ringCoords;
    }
  }

  return {
    type: "FeatureCollection",
    features: rebuilt,
  };
}
