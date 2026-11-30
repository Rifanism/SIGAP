import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { parse } from "csv-parse/sync";
import { hashPassword } from "../services/authService.js";
import { normalizeKecamatan } from "../utils/kecamatanNormalizer.js";
import type { SystemConfig } from "../types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, "../../..");
export const DATA_DIR = path.join(ROOT_DIR, "data");
export const PROCESSED_DIR = path.join(DATA_DIR, "processed");
export const SEED_DIR = path.join(DATA_DIR, "seed");
export const DB_PATH = path.join(DATA_DIR, "webgis.db");

export const DEFAULT_CONFIG: SystemConfig = {
  coverage: {
    radiusOptionsKm: [2, 3, 5],
    activeBufferKm: 3,
    targetMinutesOptions: [5, 10, 15],
    activeTargetMin: 10,
    roadCorridorMeters: 250,
    speedsKmh: {
      "Jalan Tol": 75,
      "Jalan Arteri": 50,
      "Jalan Kolektor": 40,
      "Jalan Lokal": 30,
      "Jalan Lingkungan": 20,
      "Jalan Lain": 20,
    },
  },
  choropleth: {
    mode: "equal_interval",
    customBreaks: [1, 3, 5, 10],
    palette: "amber_red",
  },
};

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (!dbInstance) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    dbInstance = new DatabaseSync(DB_PATH);
    dbInstance.exec("PRAGMA busy_timeout = 5000;");
    dbInstance.exec("PRAGMA journal_mode = WAL;");
    dbInstance.exec("PRAGMA foreign_keys = ON;");
    initSchema(dbInstance);
    seedIfEmpty(dbInstance);
  }
  return dbInstance;
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS kecamatan (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kode_kec TEXT NOT NULL DEFAULT '',
      namobj TEXT NOT NULL UNIQUE,
      nama_kecamatan TEXT NOT NULL,
      luas_km2 REAL NOT NULL,
      centroid_lat REAL NOT NULL,
      centroid_lon REAL NOT NULL,
      geometry_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pos_damkar (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nama_pos TEXT NOT NULL,
      kecamatan TEXT NOT NULL,
      alamat TEXT NOT NULL DEFAULT '',
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      jumlah_armada INTEGER NOT NULL DEFAULT 1,
      kapasitas_air_liter INTEGER NOT NULL DEFAULT 5000,
      telepon TEXT NOT NULL DEFAULT '',
      status_aktif INTEGER NOT NULL DEFAULT 1,
      catatan TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS kejadian_kebakaran (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tanggal TEXT NOT NULL,
      tahun INTEGER NOT NULL,
      bulan INTEGER NOT NULL,
      kecamatan TEXT NOT NULL,
      kelurahan TEXT NOT NULL DEFAULT '',
      alamat TEXT NOT NULL DEFAULT '',
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      penyebab TEXT NOT NULL DEFAULT 'Lain-Lain',
      objek_terdampak TEXT NOT NULL DEFAULT 'Lainnya',
      korban_jiwa INTEGER NOT NULL DEFAULT 0,
      kerugian_juta REAL NOT NULL DEFAULT 0,
      sumber_tipe TEXT NOT NULL DEFAULT 'INPUT_WEB',
      sumber_judul TEXT NOT NULL DEFAULT '',
      sumber_url TEXT NOT NULL DEFAULT '',
      petugas_input TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_kejadian_ym ON kejadian_kebakaran(tahun, bulan);
    CREATE INDEX IF NOT EXISTS idx_kejadian_kec ON kejadian_kebakaran(kecamatan);

    CREATE TABLE IF NOT EXISTS rekap_bps_bulanan (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tahun INTEGER NOT NULL,
      bulan INTEGER NOT NULL,
      nama_bulan TEXT NOT NULL,
      kompor INTEGER NOT NULL DEFAULT 0,
      lampu INTEGER NOT NULL DEFAULT 0,
      listrik INTEGER NOT NULL DEFAULT 0,
      rokok INTEGER NOT NULL DEFAULT 0,
      lain_lain INTEGER NOT NULL DEFAULT 0,
      jumlah_total INTEGER NOT NULL DEFAULT 0,
      sumber TEXT NOT NULL DEFAULT 'BPS Kota Bandar Lampung',
      UNIQUE(tahun, bulan)
    );

    CREATE TABLE IF NOT EXISTS konfigurasi_sistem (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const kecCols = db.prepare("PRAGMA table_info(kecamatan)").all() as { name: string }[];
  if (!kecCols.some((c) => c.name === "kode_kec")) {
    db.exec("ALTER TABLE kecamatan ADD COLUMN kode_kec TEXT NOT NULL DEFAULT '';");
  }

  const posCols = db.prepare("PRAGMA table_info(pos_damkar)").all() as { name: string }[];
  if (posCols.some((c) => c.name === "tipe")) {
    db.exec("ALTER TABLE pos_damkar DROP COLUMN tipe;");
  }

  const kejCols = db.prepare("PRAGMA table_info(kejadian_kebakaran)").all() as { name: string }[];
  if (kejCols.some((c) => c.name === "akurasi_koordinat")) {
    db.exec("ALTER TABLE kejadian_kebakaran DROP COLUMN akurasi_koordinat;");
  }
}

function seedIfEmpty(db: DatabaseSync): void {
  const kecCount = (db.prepare("SELECT COUNT(*) AS cnt FROM kecamatan").get() as { cnt: number }).cnt;
  if (kecCount === 0) {
    const kecPath = path.join(PROCESSED_DIR, "kecamatan_bandar_lampung.geojson");
    if (fs.existsSync(kecPath)) {
      const geojson = JSON.parse(fs.readFileSync(kecPath, "utf-8"));
      const stmt = db.prepare(`
        INSERT INTO kecamatan (kode_kec, namobj, nama_kecamatan, luas_km2, centroid_lat, centroid_lon, geometry_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const f of geojson.features) {
        const p = f.properties;
        stmt.run(
          String(p.kode_kec || ""),
          p.namobj,
          p.nama_kecamatan,
          Number(p.luas_km2),
          Number(p.centroid_lat),
          Number(p.centroid_lon),
          JSON.stringify(f.geometry),
        );
      }
    }
  }

  const posCount = (db.prepare("SELECT COUNT(*) AS cnt FROM pos_damkar").get() as { cnt: number }).cnt;
  if (posCount === 0) {
    const posCsv = path.join(SEED_DIR, "pos_damkar.csv");
    if (fs.existsSync(posCsv)) {
      const rows = parse(fs.readFileSync(posCsv, "utf-8"), { columns: true, skip_empty_lines: true }) as Record<string, string>[];
      const stmt = db.prepare(`
        INSERT INTO pos_damkar (nama_pos, kecamatan, alamat, lat, lon, jumlah_armada, kapasitas_air_liter, telepon, status_aktif, catatan)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const r of rows) {
        const norm = normalizeKecamatan(r.kecamatan);
        stmt.run(
          r.nama_pos,
          norm ? norm.displayName : r.kecamatan,
          r.alamat || "",
          Number(r.lat),
          Number(r.lon),
          Number(r.jumlah_armada || 1),
          Number(r.kapasitas_air_liter || 5000),
          r.telepon || "",
          Number(r.status_aktif ?? 1),
          r.catatan || "",
        );
      }
    }
  }

  const bpsCount = (db.prepare("SELECT COUNT(*) AS cnt FROM rekap_bps_bulanan").get() as { cnt: number }).cnt;
  if (bpsCount === 0) {
    const bpsCsv = path.join(SEED_DIR, "rekap_bps_bulanan.csv");
    if (fs.existsSync(bpsCsv)) {
      const rows = parse(fs.readFileSync(bpsCsv, "utf-8"), { columns: true, skip_empty_lines: true }) as Record<string, string>[];
      const stmt = db.prepare(`
        INSERT INTO rekap_bps_bulanan (tahun, bulan, nama_bulan, kompor, lampu, listrik, rokok, lain_lain, jumlah_total, sumber)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const r of rows) {
        stmt.run(
          Number(r.tahun),
          Number(r.bulan),
          r.nama_bulan,
          Number(r.kompor || 0),
          Number(r.lampu || 0),
          Number(r.listrik || 0),
          Number(r.rokok || 0),
          Number(r.lain_lain || 0),
          Number(r.jumlah_total || 0),
          r.sumber || "BPS Kota Bandar Lampung",
        );
      }
    }
  }

  const kejCount = (db.prepare("SELECT COUNT(*) AS cnt FROM kejadian_kebakaran").get() as { cnt: number }).cnt;
  if (kejCount === 0) {
    const kejCsv = path.join(SEED_DIR, "kejadian_kebakaran_awal.csv");
    if (fs.existsSync(kejCsv)) {
      const rows = parse(fs.readFileSync(kejCsv, "utf-8"), { columns: true, skip_empty_lines: true }) as Record<string, string>[];
      const stmt = db.prepare(`
        INSERT INTO kejadian_kebakaran (
          tanggal, tahun, bulan, kecamatan, kelurahan, alamat, lat, lon,
          penyebab, objek_terdampak, korban_jiwa, kerugian_juta,
          sumber_tipe, sumber_judul, sumber_url, petugas_input
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const r of rows) {
        const norm = normalizeKecamatan(r.kecamatan);
        const dt = r.tanggal;
        const [yr, mo] = dt.split("-").map(Number);
        stmt.run(
          dt,
          yr,
          mo,
          norm ? norm.displayName : r.kecamatan,
          r.kelurahan || "",
          r.alamat || "",
          Number(r.lat),
          Number(r.lon),
          r.penyebab || "Lain-Lain",
          r.objek_terdampak || "Lainnya",
          Number(r.korban_jiwa || 0),
          Number(r.kerugian_juta || 0),
          r.sumber_tipe || "BERITA",
          r.sumber_judul || "",
          r.sumber_url || "",
          r.petugas_input || "Seed Awal",
        );
      }
    }
  }

  const cfgRow = db.prepare("SELECT value_json FROM konfigurasi_sistem WHERE key = 'system_config'").get();
  if (!cfgRow) {
    db.prepare("INSERT INTO konfigurasi_sistem (key, value_json) VALUES ('system_config', ?)").run(
      JSON.stringify(DEFAULT_CONFIG),
    );
  }

  const adminCount = (db.prepare("SELECT COUNT(*) AS cnt FROM admin_users").get() as { cnt: number }).cnt;
  if (adminCount === 0) {
    const defaultUsername = (process.env.ADMIN_USERNAME || "admin").trim();
    const defaultPassword = process.env.ADMIN_PASSWORD || "admin123";
    const { salt, hash } = hashPassword(defaultPassword);
    db.prepare("INSERT INTO admin_users (username, password_hash, salt) VALUES (?, ?, ?)").run(
      defaultUsername,
      hash,
      salt,
    );
  }
}

export function getSystemConfig(): SystemConfig {
  const db = getDb();
  const row = db.prepare("SELECT value_json FROM konfigurasi_sistem WHERE key = 'system_config'").get() as
    | { value_json: string }
    | undefined;
  if (!row) return DEFAULT_CONFIG;
  try {
    const parsed = JSON.parse(row.value_json);
    return {
      coverage: {
        ...DEFAULT_CONFIG.coverage,
        ...(parsed.coverage ?? {}),
        speedsKmh: { ...DEFAULT_CONFIG.coverage.speedsKmh, ...(parsed.coverage?.speedsKmh ?? {}) },
      },
      choropleth: { ...DEFAULT_CONFIG.choropleth, ...(parsed.choropleth ?? {}) },
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export function saveSystemConfig(nextConfig: SystemConfig): SystemConfig {
  const db = getDb();
  db.prepare(
    `INSERT INTO konfigurasi_sistem (key, value_json, updated_at)
     VALUES ('system_config', ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`,
  ).run(JSON.stringify(nextConfig));
  return nextConfig;
}
