import type { SystemConfig } from "../types";

export interface ChoroplethBin {
  label: string;
  min: number;
  max: number;
  color: string;
}

/**
 * Calm, eye-friendly sequential cartographic ramps starting from clean neutral slate
 * for zero-case areas up to rich Damkar crimson for hotspots.
 */
const PALETTES: Record<SystemConfig["choropleth"]["palette"], string[]> = {
  amber_red: ["#f4f6f8", "#fee2c5", "#f9a870", "#dc5239", "#991b1b"],
  crimson: ["#f4f6f8", "#fce7ea", "#f4b2bc", "#df6074", "#9f1d2c"],
  teal_blue: ["#f4f6f8", "#d9eef3", "#9ad0dc", "#3e97ad", "#1b6c80"],
};

/**
 * 5-tone desaturated cartographic palette carefully distributed by kecamatan adjacency
 * so neighboring polygons read distinctly while staying calm beneath roads, buffer, & markers.
 */
const KECAMATAN_ADMIN_COLORS: Record<string, string> = {
  BUMIWARAS: "#efe8dc",
  ENGGAL: "#eae3ef",
  KEDAMAIAN: "#dfe8f2",
  KEDATON: "#e0ece2",
  KEMILING: "#e0ece2",
  LABUHANRATU: "#eae3ef",
  LANGKAPURA: "#f2e3dc",
  PANJANG: "#eae3ef",
  RAJABASA: "#dfe8f2",
  SUKABUMI: "#e0ece2",
  SUKARAME: "#f2e3dc",
  "TANJUNGKARANG BARAT": "#dfe8f2",
  "TANJUNGKARANG PUSAT": "#f2e3dc",
  "TANJUNGKARANG TIMUR": "#efe8dc",
  TANJUNGSENANG: "#efe8dc",
  "TELUKBETUNG BARAT": "#efe8dc",
  "TELUKBETUNG SELATAN": "#dfe8f2",
  "TELUKBETUNG TIMUR": "#f2e3dc",
  "TELUKBETUNG UTARA": "#e0ece2",
  WAYHALIM: "#dfe8f2",
};

export function getKecamatanAdminColor(namobjOrName: string): string {
  const key = namobjOrName.trim().toUpperCase();
  if (KECAMATAN_ADMIN_COLORS[key]) return KECAMATAN_ADMIN_COLORS[key];
  const compact = key.replace(/\s+/g, "");
  for (const [k, color] of Object.entries(KECAMATAN_ADMIN_COLORS)) {
    if (k.replace(/\s+/g, "") === compact) return color;
  }
  return "#d8e0e6";
}

/**
 * Compute dynamic choropleth bins directly from live feature counts and config settings.
 */
export function buildChoroplethScale(
  values: number[],
  cfg: SystemConfig["choropleth"],
): { bins: ChoroplethBin[]; getColor: (v: number) => string } {
  const colors = PALETTES[cfg.palette] ?? PALETTES.amber_red;
  const nonZero = values.filter((v) => v > 0).sort((a, b) => a - b);

  if (nonZero.length === 0) {
    const bins: ChoroplethBin[] = [{ label: "0 kasus", min: 0, max: 0, color: colors[0] }];
    return { bins, getColor: () => colors[0] };
  }

  let edges: number[] = [];
  if (cfg.mode === "custom" && cfg.customBreaks.length >= 3) {
    edges = [...cfg.customBreaks].sort((a, b) => a - b).slice(0, 4);
  } else if (cfg.mode === "quantile") {
    const q = (p: number) => nonZero[Math.min(nonZero.length - 1, Math.floor(p * (nonZero.length - 1)))];
    const raw = [1, q(0.33), q(0.66), q(0.9), Math.max(...nonZero)];
    edges = Array.from(new Set(raw)).sort((a, b) => a - b);
  } else {
    const maxVal = Math.max(...nonZero);
    if (maxVal <= 3) {
      edges = [1, 2, 3];
    } else {
      const step = Math.ceil(maxVal / 4);
      edges = [1, 1 + step, 1 + step * 2, 1 + step * 3];
    }
  }

  const thresholds = Array.from(new Set(edges.filter((x) => x >= 1))).sort((a, b) => a - b);
  const bins: ChoroplethBin[] = [{ label: "0 kasus", min: 0, max: 0, color: colors[0] }];

  for (let i = 0; i < thresholds.length; i++) {
    const min = thresholds[i];
    const next = thresholds[i + 1];
    const color = colors[Math.min(i + 1, colors.length - 1)];
    if (next !== undefined && next > min) {
      bins.push({
        label: next - 1 === min ? `${min} kasus` : `${min}–${next - 1} kasus`,
        min,
        max: next - 1,
        color,
      });
    } else if (i === thresholds.length - 1) {
      bins.push({
        label: `${min}+ kasus`,
        min,
        max: Infinity,
        color,
      });
    }
  }

  const getColor = (v: number): string => {
    if (v <= 0) return bins[0].color;
    for (let i = bins.length - 1; i >= 1; i--) {
      if (v >= bins[i].min) return bins[i].color;
    }
    return bins[1]?.color ?? colors[1];
  };

  return { bins, getColor };
}
