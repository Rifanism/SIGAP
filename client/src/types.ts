export interface KecamatanProperties {
  id: number;
  kode_kec?: string;
  namobj: string;
  nama_kecamatan: string;
  luas_km2: number;
  centroid_lat: number;
  centroid_lon: number;
  jumlah_kasus: number;
  total_korban: number;
  total_kerugian_juta: number;
  kepadatan_kasus_per_km2: number;
}

export type KecamatanGeoJSON = GeoJSON.FeatureCollection<
  GeoJSON.Polygon | GeoJSON.MultiPolygon,
  KecamatanProperties
>;

export interface PosDamkar {
  id: number;
  nama_pos: string;
  kecamatan: string;
  alamat: string;
  lat: number;
  lon: number;
  jumlah_armada: number;
  kapasitas_air_liter: number;
  telepon: string;
  status_aktif: number;
  catatan: string;
  updated_at: string;
}

export interface SimulationStation {
  id: string;
  nama_pos: string;
  lat: number;
  lon: number;
  is_simulasi: true;
}

export interface KejadianKebakaran {
  id: number;
  tanggal: string;
  tahun: number;
  bulan: number;
  kecamatan: string;
  kelurahan: string;
  alamat: string;
  lat: number;
  lon: number;
  penyebab: string;
  objek_terdampak: string;
  korban_jiwa: number;
  kerugian_juta: number;
  sumber_tipe: string;
  sumber_judul: string;
  sumber_url: string;
  petugas_input: string;
  created_at: string;
}

export interface RekapBpsRow {
  id: number;
  tahun: number;
  bulan: number;
  nama_bulan: string;
  kompor: number;
  lampu: number;
  listrik: number;
  rokok: number;
  lain_lain: number;
  jumlah_total: number;
  sumber: string;
  terpetakan_kecamatan: number;
}

export interface SystemConfig {
  coverage: {
    radiusOptionsKm: number[];
    activeBufferKm: number;
    targetMinutesOptions: number[];
    activeTargetMin: number;
    roadCorridorMeters: number;
    speedsKmh: Record<string, number>;
  };
  choropleth: {
    mode: "equal_interval" | "quantile" | "custom";
    customBreaks: number[];
    palette: "amber_red" | "crimson" | "teal_blue";
  };
}

export interface KecamatanCoverageMetric {
  namobj: string;
  nama_kecamatan: string;
  luas_km2: number;
  buffer_pct: number;
  isochrone_pct: number;
  blind_spot_pct: number;
  nearest_pos: string;
  nearest_dist_km: number;
}

export interface CoverageAnalysisResponse {
  params: {
    bufferKm: number;
    targetMin: number;
    speedsKmh: Record<string, number>;
  };
  summary: {
    station_count: number;
    simulation_count: number;
    city_area_km2: number;
    buffer_coverage_pct: number;
    isochrone_coverage_pct: number;
    settlement_coverage_pct: number;
  };
  buffer_geojson: GeoJSON.FeatureCollection;
  isochrone_polygon_geojson: GeoJSON.FeatureCollection;
  isochrone_roads_geojson: GeoJSON.FeatureCollection;
  kecamatan_coverage: KecamatanCoverageMetric[];
}

export interface FilterState {
  tahun: string;
  bulan: string;
  penyebab: string;
  sumber: string;
}

export interface LayerVisibility {
  choropleth: boolean;
  labels: boolean;
  kejadianPoints: boolean;
  heatmapGlow: boolean;
  posDamkar: boolean;
  bufferZone: boolean;
  isochroneRoads: boolean;
  isochronePolygon: boolean;
  jalan: boolean;
  pemukiman: boolean;
  objekVital: boolean;
}

export type PolygonColorMode = "admin" | "choropleth";
export type AppMode = "analyze" | "simulate";
export type PickTarget = null | "kejadian" | "pos_damkar";

export interface AuthUser {
  username: string;
}
