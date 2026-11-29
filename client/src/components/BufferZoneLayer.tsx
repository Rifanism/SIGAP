import { useEffect, useRef } from "react";
import L from "leaflet";
import { useMap } from "react-leaflet";

interface BufferStation {
  lat: number;
  lon: number;
}

interface BufferZoneLayerProps {
  visible: boolean;
  stations: BufferStation[];
  bufferKm: number;
}

const TWO_PI = Math.PI * 2;
const EARTH_CIRCUMFERENCE_M = 40075016.686;

function normalizeAngle(a: number): number {
  const m = a % TWO_PI;
  return m < 0 ? m + TWO_PI : m;
}

/**
 * Computes exposed outer angular intervals [start, end] on circle `i`
 * not covered by any other circle `j` in screen pixel coordinates.
 */
function computeExposedArcs(
  circles: { x: number; y: number; r: number }[],
  idx: number,
): [number, number][] {
  const ci = circles[idx];
  if (ci.r <= 0.5) return [];

  const covered: [number, number][] = [];
  for (let j = 0; j < circles.length; j++) {
    if (j === idx) continue;
    const cj = circles[j];
    const dx = cj.x - ci.x;
    const dy = cj.y - ci.y;
    const d = Math.hypot(dx, dy);

    // Disjoint circles
    if (d >= ci.r + cj.r - 0.05) continue;
    // Circle i is completely inside circle j
    if (d + ci.r <= cj.r + 0.05) return [];
    // Circle j is strictly inside circle i
    if (d + cj.r <= ci.r + 0.05) continue;

    const theta = Math.atan2(dy, dx);
    const cosAlpha = Math.max(-1, Math.min(1, (d * d + ci.r * ci.r - cj.r * cj.r) / (2 * d * ci.r)));
    const alpha = Math.acos(cosAlpha);

    const start = normalizeAngle(theta - alpha);
    const end = normalizeAngle(theta + alpha);
    if (start <= end) {
      covered.push([start, end]);
    } else {
      covered.push([start, TWO_PI]);
      covered.push([0, end]);
    }
  }

  if (covered.length === 0) return [[0, TWO_PI]];

  covered.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [covered[0]];
  for (let k = 1; k < covered.length; k++) {
    const prev = merged[merged.length - 1];
    const cur = covered[k];
    if (cur[0] <= prev[1] + 1e-4) {
      if (cur[1] > prev[1]) prev[1] = cur[1];
    } else {
      merged.push(cur);
    }
  }

  const exposed: [number, number][] = [];
  let cursor = 0;
  for (const [s, e] of merged) {
    if (s > cursor + 1e-4) exposed.push([cursor, s]);
    if (e > cursor) cursor = e;
  }
  if (cursor < TWO_PI - 1e-4) exposed.push([cursor, TWO_PI]);
  return exposed;
}

export function BufferZoneLayer({ visible, stations, bufferKm }: BufferZoneLayerProps) {
  const map = useMap();
  const stateRef = useRef({ visible, stations, km: bufferKm });
  const animRef = useRef<{
    rafId: number | null;
    fromKm: number;
    toKm: number;
    startTime: number;
    duration: number;
  }>({
    rafId: null,
    fromKm: bufferKm,
    toKm: bufferKm,
    startTime: 0,
    duration: 0,
  });

  const rendererRef = useRef<(L.Canvas & { _redraw: () => void; _ctx?: CanvasRenderingContext2D; _container?: HTMLCanvasElement }) | null>(null);
  const scratchRef = useRef<HTMLCanvasElement | null>(null);

  // Keep latest props synced cleanly
  stateRef.current.visible = visible;
  stateRef.current.stations = stations;

  useEffect(() => {
    if (!map.getPane("bufferPane")) {
      const pane = map.createPane("bufferPane");
      pane.style.zIndex = "425";
      pane.style.pointerEvents = "none";
    }

    const BufferCanvas = L.Canvas.extend({
      _draw(this: L.Canvas & { _ctx?: CanvasRenderingContext2D; _container?: HTMLCanvasElement }) {
        const ctx = this._ctx;
        const container = this._container;
        const { visible: isVis, stations: stList, km } = stateRef.current;
        if (!ctx || !container || !isVis || stList.length === 0 || km <= 0) return;

        const leafletMap = (this as unknown as { _map?: L.Map })._map;
        const zoom = (this as unknown as { _zoom?: number })._zoom;
        if (!leafletMap || zoom === undefined) return;

        const scalePow = 256 * Math.pow(2, zoom);
        const circles = stList.map((st) => {
          const pt = leafletMap.latLngToLayerPoint([st.lat, st.lon]);
          const metersPerPx = (EARTH_CIRCUMFERENCE_M * Math.cos((st.lat * Math.PI) / 180)) / scalePow;
          const r = (km * 1000) / Math.max(metersPerPx, 0.001);
          return { x: pt.x, y: pt.y, r };
        });

        // 1. Uniform soft fill via scratch canvas (prevents double-opacity overlap darkening)
        if (!scratchRef.current) {
          scratchRef.current = document.createElement("canvas");
        }
        const scratch = scratchRef.current;
        if (scratch.width !== container.width || scratch.height !== container.height) {
          scratch.width = container.width;
          scratch.height = container.height;
        }
        const sCtx = scratch.getContext("2d");
        if (sCtx) {
          sCtx.setTransform(1, 0, 0, 1, 0, 0);
          sCtx.clearRect(0, 0, scratch.width, scratch.height);
          sCtx.setTransform(ctx.getTransform());
          sCtx.fillStyle = "#dc2626";
          sCtx.beginPath();
          for (const c of circles) {
            sCtx.moveTo(c.x + c.r, c.y);
            sCtx.arc(c.x, c.y, c.r, 0, TWO_PI);
          }
          sCtx.fill();

          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalAlpha = 0.045;
          ctx.drawImage(scratch, 0, 0);
          ctx.restore();
        }

        // 2. Compute exposed outer union arcs once per station
        const allArcs: { cx: number; cy: number; r: number; arcs: [number, number][] }[] = [];
        for (let i = 0; i < circles.length; i++) {
          const arcs = computeExposedArcs(circles, i);
          if (arcs.length > 0) {
            allArcs.push({ cx: circles[i].x, cy: circles[i].y, r: circles[i].r, arcs });
          }
        }

        const strokePass = (color: string, width: number) => {
          ctx.save();
          ctx.strokeStyle = color;
          ctx.lineWidth = width;
          ctx.lineCap = "round";
          ctx.setLineDash([8, 5]);
          ctx.beginPath();
          for (const item of allArcs) {
            for (const [start, end] of item.arcs) {
              const sx = item.cx + item.r * Math.cos(start);
              const sy = item.cy + item.r * Math.sin(start);
              ctx.moveTo(sx, sy);
              ctx.arc(item.cx, item.cy, item.r, start, end);
            }
          }
          ctx.stroke();
          ctx.restore();
        };

        // 3. Crisp white halo + crimson red dashed ring
        strokePass("rgba(255, 255, 255, 0.88)", 4.4);
        strokePass("rgba(220, 38, 38, 0.96)", 2.4);
      },
    });

    const renderer = new (BufferCanvas as unknown as new (opts: L.RendererOptions) => L.Canvas & { _redraw: () => void })({
      padding: 0.5,
      pane: "bufferPane",
    });
    renderer.addTo(map);
    rendererRef.current = renderer;

    return () => {
      if (animRef.current.rafId !== null) {
        cancelAnimationFrame(animRef.current.rafId);
        animRef.current.rafId = null;
      }
      renderer.remove();
      rendererRef.current = null;
    };
  }, [map]);

  // Smooth 60 FPS radius transitions (instant during drag, eased on preset jump)
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;

    const prevKm = stateRef.current.km;
    const delta = Math.abs(bufferKm - prevKm);

    if (animRef.current.rafId !== null) {
      cancelAnimationFrame(animRef.current.rafId);
      animRef.current.rafId = null;
    }

    if (!visible || delta < 0.001 || delta <= 0.35) {
      stateRef.current.km = bufferKm;
      renderer._redraw();
      return;
    }

    animRef.current.fromKm = prevKm;
    animRef.current.toKm = bufferKm;
    animRef.current.startTime = performance.now();
    animRef.current.duration = 180;

    const tick = (now: number) => {
      const elapsed = now - animRef.current.startTime;
      const t = Math.min(1, elapsed / animRef.current.duration);
      const eased = 1 - Math.pow(1 - t, 3); // cubic ease-out
      stateRef.current.km = animRef.current.fromKm + (animRef.current.toKm - animRef.current.fromKm) * eased;
      rendererRef.current?._redraw();
      if (t < 1) {
        animRef.current.rafId = requestAnimationFrame(tick);
      } else {
        animRef.current.rafId = null;
      }
    };

    animRef.current.rafId = requestAnimationFrame(tick);
  }, [bufferKm, visible, stations]);

  return null;
}
