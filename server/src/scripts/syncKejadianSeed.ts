import fs from "node:fs";
import path from "node:path";
import { parse } from "csv-parse/sync";
import { SEED_DIR, ensureDbReady, getPool } from "../db/database.js";
import { normalizeKecamatan } from "../utils/kecamatanNormalizer.js";

/**
 * Replace all rows in `kejadian_kebakaran` with `data/seed/kejadian_kebakaran_awal.csv`.
 * Usage:
 *   npm run sync:kejadian
 *   DATABASE_URL="postgresql://..." npm run sync:kejadian
 */
async function main() {
  const targetUrl = process.argv[2];
  if (targetUrl) {
    process.env.DATABASE_URL = targetUrl;
  }

  const pool = await ensureDbReady();
  const kejCsv = path.join(SEED_DIR, "kejadian_kebakaran_awal.csv");
  if (!fs.existsSync(kejCsv)) {
    throw new Error(`Seed CSV tidak ditemukan: ${kejCsv}`);
  }

  const rows = parse(fs.readFileSync(kejCsv, "utf-8"), {
    columns: true,
    skip_empty_lines: true,
  }) as Record<string, string>[];

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("TRUNCATE TABLE kejadian_kebakaran RESTART IDENTITY");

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

    await client.query("COMMIT");
    const countRes = await pool.query<{ cnt: number }>("SELECT COUNT(*)::int AS cnt FROM kejadian_kebakaran");
    console.log(`Sinkronisasi selesai: ${countRes.rows[0].cnt} kejadian kebakaran aktif di database.`);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Gagal sinkronisasi kejadian:", err);
  process.exit(1);
});
