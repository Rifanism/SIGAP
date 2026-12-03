import type {
  AuthUser,
  CoverageAnalysisResponse,
  FilterState,
  KecamatanGeoJSON,
  KejadianKebakaran,
  PosDamkar,
  RekapBpsRow,
  SimulationStation,
  SystemConfig,
} from "./types";

let onUnauthorized: (() => void) | null = null;

export function setUnauthorizedHandler(cb: (() => void) | null) {
  onUnauthorized = cb;
}

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "same-origin", ...init });
  if (!res.ok) {
    if (res.status === 401 && url !== "/api/auth/login") {
      onUnauthorized?.();
    }
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `HTTP ${res.status}`);
  }
  return res.json();
}

function buildFilterSearch(filters: FilterState): string {
  const q = new URLSearchParams();
  if (filters.tahun !== "all") q.set("tahun", filters.tahun);
  if (filters.bulan !== "all") q.set("bulan", filters.bulan);
  if (filters.penyebab !== "all") q.set("penyebab", filters.penyebab);
  if (filters.sumber !== "all") q.set("sumber", filters.sumber);
  const str = q.toString();
  return str ? `?${str}` : "";
}

export const api = {
  getKecamatanLayer: (filters: FilterState) =>
    jsonFetch<KecamatanGeoJSON>(`/api/layers/kecamatan${buildFilterSearch(filters)}`),

  getKotaLayer: () => jsonFetch<GeoJSON.FeatureCollection>("/api/layers/kota"),
  getJalanLayer: () => jsonFetch<GeoJSON.FeatureCollection>("/data/jalan_bandar_lampung.geojson"),
  getPemukimanLayer: () => jsonFetch<GeoJSON.FeatureCollection>("/data/pemukiman_bandar_lampung.geojson"),
  getObjekVitalLayer: () => jsonFetch<GeoJSON.FeatureCollection>("/api/layers/objek-vital"),

  getPosDamkar: () => jsonFetch<PosDamkar[]>("/api/pos-damkar"),

  createPosDamkar: (payload: Partial<PosDamkar>) =>
    jsonFetch<PosDamkar>("/api/pos-damkar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  updatePosDamkar: (id: number, payload: Partial<PosDamkar>) =>
    jsonFetch<PosDamkar>(`/api/pos-damkar/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  deletePosDamkar: (id: number) =>
    jsonFetch<{ deleted: boolean }>(`/api/pos-damkar/${id}`, { method: "DELETE" }),

  analyzeCoverage: (payload: {
    bufferKm: number;
    targetMin: number;
    speedsKmh?: Record<string, number>;
    disabledIds: number[];
    simulationStations: SimulationStation[];
  }) =>
    jsonFetch<CoverageAnalysisResponse>("/api/coverage/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  analyzeBuffer: (
    payload: {
      bufferKm: number;
      disabledIds: number[];
      simulationStations: SimulationStation[];
    },
    signal?: AbortSignal,
  ) =>
    jsonFetch<{
      bufferKm: number;
      buffer_coverage_pct: number;
      kecamatan_buffer: { namobj: string; nama_kecamatan: string; buffer_pct: number }[];
    }>("/api/coverage/buffer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    }),

  getKejadian: (filters: FilterState) =>
    jsonFetch<KejadianKebakaran[]>(`/api/kejadian${buildFilterSearch(filters)}`),

  createKejadian: (payload: Partial<KejadianKebakaran>) =>
    jsonFetch<KejadianKebakaran>("/api/kejadian", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  deleteKejadian: (id: number) =>
    jsonFetch<{ deleted: boolean }>(`/api/kejadian/${id}`, { method: "DELETE" }),

  getBpsRekap: (tahun = "all") =>
    jsonFetch<RekapBpsRow[]>(`/api/bps-rekap${tahun !== "all" ? `?tahun=${tahun}` : ""}`),

  getConfig: () => jsonFetch<SystemConfig>("/api/config"),

  getAuthMe: () => jsonFetch<{ authenticated: boolean; user: AuthUser | null }>("/api/auth/me"),

  login: (username: string, password: string) =>
    jsonFetch<{ authenticated: boolean; user: AuthUser }>("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }),

  logout: () =>
    jsonFetch<{ authenticated: boolean }>("/api/auth/logout", {
      method: "POST",
    }),

  changePassword: (currentPassword: string, newPassword: string) =>
    jsonFetch<{ updated: boolean }>("/api/auth/change-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
};
