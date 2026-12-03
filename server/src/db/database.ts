import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { parse } from "csv-parse/sync";
import { hashPassword } from "../services/authService.js";
import { normalizeKecamatan } from "../utils/kecamatanNormalizer.js";
import type { SystemConfig } from "../types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = fs.existsSync(path.join(process.cwd(), "data/processed"))
  ? process.cwd()
  : path.resolve(__dirname, "../../..");

try {
  const envPath = path.join(ROOT_DIR, ".env");
  if (fs.existsSync(envPath)) {
    process.loadEnvFile?.(envPath);
  }
} catch {
  // .env file is optional (e.g. environment variables provided directly by Vercel)
}
export const DATA_DIR = path.join(ROOT_DIR, "data");
export const PROCESSED_DIR = path.join(DATA_DIR, "processed");
export const SEED_DIR = path.join(DATA_DIR, "seed");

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

let poolInstance: Pool | null = null;
let initPromise: Promise<void> | null = null;

export function getPool(): Pool {
  if (!poolInstance) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL is not configured. Set DATABASE_URL in .env or environment variables.");
    }
    const isLocal =
      connectionString.includes("localhost") ||
      connectionString.includes("127.0.0.1") ||
      connectionString.includes("sslmode=disable");

    poolInstance = new Pool({
      connectionString,
      max: 5,
      idleTimeoutMillis: 20000,
      connectionTimeoutMillis: 10000,
      ssl: isLocal ? false : { rejectUnauthorized: false },
    });
  }
  return poolInstance;
}

export async function ensureDbReady(): Promise<Pool> {
  const pool = getPool();
  if (!initPromise) {
    initPromise = (async () => {
      const regRes = await pool.query<{ ready: boolean }>(
        `SELECT (
          to_regclass('public.kecamatan') IS NOT NULL
          AND to_regclass('public.pos_damkar') IS NOT NULL
          AND to_regclass('public.kejadian_kebakaran') IS NOT NULL
          AND to_regclass('public.rekap_bps_bulanan') IS NOT NULL
          AND to_regclass('public.konfigurasi_sistem') IS NOT NULL
          AND to_regclass('public.admin_users') IS NOT NULL
          AND to_regclass('public.admin_sessions') IS NOT NULL
        ) AS ready`,
      );
      if (regRes.rows[0]?.ready) {
        const seedRes = await pool.query<{ seeded: boolean }>(
          "SELECT (EXISTS (SELECT 1 FROM kecamatan) AND EXISTS (SELECT 1 FROM admin_users)) AS seeded",
        );
        if (seedRes.rows[0]?.seeded) {
          return;
        }
      }
      await initSchema(pool);
      await seedIfEmpty(pool);
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  await initPromise;
  return pool;
}

async function initSchema(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS kecamatan (
      id SERIAL PRIMARY KEY,
      kode_kec TEXT NOT NULL DEFAULT '',
      namobj TEXT NOT NULL UNIQUE,
      nama_kecamatan TEXT NOT NULL,
      luas_km2 DOUBLE PRECISION NOT NULL,
      centroid_lat DOUBLE PRECISION NOT NULL,
      centroid_lon DOUBLE PRECISION NOT NULL,
      geometry_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pos_damkar (
      id SERIAL PRIMARY KEY,
      nama_pos TEXT NOT NULL,
      kecamatan TEXT NOT NULL,
      alamat TEXT NOT NULL DEFAULT '',
      lat DOUBLE PRECISION NOT NULL,
      lon DOUBLE PRECISION NOT NULL,
      jumlah_armada INTEGER NOT NULL DEFAULT 1,
      kapasitas_air_liter INTEGER NOT NULL DEFAULT 5000,
      telepon TEXT NOT NULL DEFAULT '',
      status_aktif INTEGER NOT NULL DEFAULT 1,
      catatan TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS kejadian_kebakaran (
      id SERIAL PRIMARY KEY,
      tanggal TEXT NOT NULL,
      tahun INTEGER NOT NULL,
      bulan INTEGER NOT NULL,
      kecamatan TEXT NOT NULL,
      kelurahan TEXT NOT NULL DEFAULT '',
      alamat TEXT NOT NULL DEFAULT '',
      lat DOUBLE PRECISION NOT NULL,
      lon DOUBLE PRECISION NOT NULL,
      penyebab TEXT NOT NULL DEFAULT 'Lain-Lain',
      objek_terdampak TEXT NOT NULL DEFAULT 'Lainnya',
      korban_jiwa INTEGER NOT NULL DEFAULT 0,
      kerugian_juta DOUBLE PRECISION NOT NULL DEFAULT 0,
      sumber_tipe TEXT NOT NULL DEFAULT 'INPUT_WEB',
      sumber_judul TEXT NOT NULL DEFAULT '',
      sumber_url TEXT NOT NULL DEFAULT '',
      petugas_input TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_kejadian_ym ON kejadian_kebakaran(tahun, bulan);
    CREATE INDEX IF NOT EXISTS idx_kejadian_kec ON kejadian_kebakaran(kecamatan);

    CREATE TABLE IF NOT EXISTS rekap_bps_bulanan (
      id SERIAL PRIMARY KEY,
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
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS admin_users (
      id SERIAL PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS admin_sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

async function seedIfEmpty(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(982451)");

    const kecRes = await client.query<{ cnt: number }>("SELECT COUNT(*)::int AS cnt FROM kecamatan");
    if (kecRes.rows[0].cnt === 0) {
      const kecPath = path.join(PROCESSED_DIR, "kecamatan_bandar_lampung.geojson");
      if (fs.existsSync(kecPath)) {
        const geojson = JSON.parse(fs.readFileSync(kecPath, "utf-8"));
        const feats = geojson.features as { properties: Record<string, unknown>; geometry: unknown }[];
        if (feats.length > 0) {
          await client.query(
            `INSERT INTO kecamatan (kode_kec, namobj, nama_kecamatan, luas_km2, centroid_lat, centroid_lon, geometry_json)
             SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::double precision[], $5::double precision[], $6::double precision[], $7::text[])
             ON CONFLICT (namobj) DO NOTHING`,
            [
              feats.map((f) => String(f.properties.kode_kec || "")),
              feats.map((f) => String(f.properties.namobj)),
              feats.map((f) => String(f.properties.nama_kecamatan)),
              feats.map((f) => Number(f.properties.luas_km2)),
              feats.map((f) => Number(f.properties.centroid_lat)),
              feats.map((f) => Number(f.properties.centroid_lon)),
              feats.map((f) => JSON.stringify(f.geometry)),
            ],
          );
        }
      }
    }

    const posRes = await client.query<{ cnt: number }>("SELECT COUNT(*)::int AS cnt FROM pos_damkar");
    if (posRes.rows[0].cnt === 0) {
      const posCsv = path.join(SEED_DIR, "pos_damkar.csv");
      if (fs.existsSync(posCsv)) {
        const rows = parse(fs.readFileSync(posCsv, "utf-8"), {
          columns: true,
          skip_empty_lines: true,
        }) as Record<string, string>[];
        if (rows.length > 0) {
          await client.query(
            `INSERT INTO pos_damkar (nama_pos, kecamatan, alamat, lat, lon, jumlah_armada, kapasitas_air_liter, telepon, status_aktif, catatan)
             SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::double precision[], $5::double precision[], $6::int[], $7::int[], $8::text[], $9::int[], $10::text[])`,
            [
              rows.map((r) => r.nama_pos),
              rows.map((r) => normalizeKecamatan(r.kecamatan)?.displayName ?? r.kecamatan),
              rows.map((r) => r.alamat || ""),
              rows.map((r) => Number(r.lat)),
              rows.map((r) => Number(r.lon)),
              rows.map((r) => Number(r.jumlah_armada || 1)),
              rows.map((r) => Number(r.kapasitas_air_liter || 5000)),
              rows.map((r) => r.telepon || ""),
              rows.map((r) => Number(r.status_aktif ?? 1)),
              rows.map((r) => r.catatan || ""),
            ],
          );
        }
      }
    }

    const bpsRes = await client.query<{ cnt: number }>("SELECT COUNT(*)::int AS cnt FROM rekap_bps_bulanan");
    if (bpsRes.rows[0].cnt === 0) {
      const bpsCsv = path.join(SEED_DIR, "rekap_bps_bulanan.csv");
      if (fs.existsSync(bpsCsv)) {
        const rows = parse(fs.readFileSync(bpsCsv, "utf-8"), {
          columns: true,
          skip_empty_lines: true,
        }) as Record<string, string>[];
        if (rows.length > 0) {
          await client.query(
            `INSERT INTO rekap_bps_bulanan (tahun, bulan, nama_bulan, kompor, lampu, listrik, rokok, lain_lain, jumlah_total, sumber)
             SELECT * FROM UNNEST($1::int[], $2::int[], $3::text[], $4::int[], $5::int[], $6::int[], $7::int[], $8::int[], $9::int[], $10::text[])
             ON CONFLICT (tahun, bulan) DO NOTHING`,
            [
              rows.map((r) => Number(r.tahun)),
              rows.map((r) => Number(r.bulan)),
              rows.map((r) => r.nama_bulan),
              rows.map((r) => Number(r.kompor || 0)),
              rows.map((r) => Number(r.lampu || 0)),
              rows.map((r) => Number(r.listrik || 0)),
              rows.map((r) => Number(r.rokok || 0)),
              rows.map((r) => Number(r.lain_lain || 0)),
              rows.map((r) => Number(r.jumlah_total || 0)),
              rows.map((r) => r.sumber || "BPS Kota Bandar Lampung"),
            ],
          );
        }
      }
    }

    const kejRes = await client.query<{ cnt: number }>("SELECT COUNT(*)::int AS cnt FROM kejadian_kebakaran");
    if (kejRes.rows[0].cnt === 0) {
      const kejCsv = path.join(SEED_DIR, "kejadian_kebakaran_awal.csv");
      if (fs.existsSync(kejCsv)) {
        const rows = parse(fs.readFileSync(kejCsv, "utf-8"), {
          columns: true,
          skip_empty_lines: true,
        }) as Record<string, string>[];
        if (rows.length > 0) {
          const years = rows.map((r) => Number(r.tanggal.split("-")[0]));
          const months = rows.map((r) => Number(r.tanggal.split("-")[1]));
          await client.query(
            `INSERT INTO kejadian_kebakaran (
              tanggal, tahun, bulan, kecamatan, kelurahan, alamat, lat, lon,
              penyebab, objek_terdampak, korban_jiwa, kerugian_juta,
              sumber_tipe, sumber_judul, sumber_url, petugas_input
            )
            SELECT * FROM UNNEST(
              $1::text[], $2::int[], $3::int[], $4::text[], $5::text[], $6::text[], $7::double precision[], $8::double precision[],
              $9::text[], $10::text[], $11::int[], $12::double precision[], $13::text[], $14::text[], $15::text[], $16::text[]
            )`,
            [
              rows.map((r) => r.tanggal),
              years,
              months,
              rows.map((r) => normalizeKecamatan(r.kecamatan)?.displayName ?? r.kecamatan),
              rows.map((r) => r.kelurahan || ""),
              rows.map((r) => r.alamat || ""),
              rows.map((r) => Number(r.lat)),
              rows.map((r) => Number(r.lon)),
              rows.map((r) => r.penyebab || "Lain-Lain"),
              rows.map((r) => r.objek_terdampak || "Lainnya"),
              rows.map((r) => Number(r.korban_jiwa || 0)),
              rows.map((r) => Number(r.kerugian_juta || 0)),
              rows.map((r) => r.sumber_tipe || "BERITA"),
              rows.map((r) => r.sumber_judul || ""),
              rows.map((r) => r.sumber_url || ""),
              rows.map((r) => r.petugas_input || "Seed Awal"),
            ],
          );
        }
      }
    }

    const cfgRes = await client.query<{ value_json: string }>(
      "SELECT value_json FROM konfigurasi_sistem WHERE key = 'system_config'",
    );
    if (cfgRes.rowCount === 0) {
      await client.query(
        `INSERT INTO konfigurasi_sistem (key, value_json)
         VALUES ('system_config', $1)
         ON CONFLICT (key) DO NOTHING`,
        [JSON.stringify(DEFAULT_CONFIG)],
      );
    }

    const adminRes = await client.query<{ cnt: number }>("SELECT COUNT(*)::int AS cnt FROM admin_users");
    if (adminRes.rows[0].cnt === 0) {
      const defaultUsername = (process.env.ADMIN_USERNAME || "admin").trim();
      const defaultPassword = process.env.ADMIN_PASSWORD || "admin123";
      const { salt, hash } = hashPassword(defaultPassword);
      await client.query(
        `INSERT INTO admin_users (username, password_hash, salt)
         VALUES ($1, $2, $3)
         ON CONFLICT (username) DO NOTHING`,
        [defaultUsername, hash, salt],
      );
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function getSystemConfig(): Promise<SystemConfig> {
  const pool = getPool();
  const res = await pool.query<{ value_json: string }>(
    "SELECT value_json FROM konfigurasi_sistem WHERE key = 'system_config'",
  );
  const row = res.rows[0];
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

export async function saveSystemConfig(nextConfig: SystemConfig): Promise<SystemConfig> {
  const pool = getPool();
  await pool.query(
    `INSERT INTO konfigurasi_sistem (key, value_json, updated_at)
     VALUES ('system_config', $1, NOW())
     ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = NOW()`,
    [JSON.stringify(nextConfig)],
  );
  return nextConfig;
}
