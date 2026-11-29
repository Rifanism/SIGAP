export interface KecamatanRecord {
  id: number;
  kode_kec: string;
  namobj: string;
  nama_kecamatan: string;
  luas_km2: number;
  centroid_lat: number;
  centroid_lon: number;
  geometry_json: string;
}

export interface PosDamkarRecord {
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

export interface KejadianRecord {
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
  sumber_tipe: "DAMKAR" | "BERITA" | "INPUT_WEB" | "BPS" | string;
  sumber_judul: string;
  sumber_url: string;
  petugas_input: string;
  created_at: string;
}

export interface RekapBpsRecord {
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

export interface SimulationStationInput {
  id?: string | number;
  nama_pos: string;
  lat: number;
  lon: number;
  is_simulasi?: boolean;
}
