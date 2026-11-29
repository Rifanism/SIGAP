import assert from "node:assert/strict";
import http from "node:http";
import { createApp } from "./index.js";

async function runTests() {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 4000}`;

  try {
    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.status, "ok");

    const kecGeo = await fetch(`${baseUrl}/api/layers/kecamatan`).then((r) => r.json());
    assert.equal(kecGeo.type, "FeatureCollection");
    assert.equal(kecGeo.features.length, 20, "Must have 20 kecamatan of Kota Bandar Lampung");
    assert.ok(
      kecGeo.features.every((f: { properties: { kode_kec?: string } }) => /^18\.71\.\d{2}$/.test(f.properties.kode_kec || "")),
      "Every kecamatan must include Kemendagri kode_kec 18.71.xx",
    );

    const bps = await fetch(`${baseUrl}/api/bps-rekap`).then((r) => r.json());
    assert.equal(bps.length, 36, "Must have 36 BPS monthly rows (2023-2025)");

    const posList = await fetch(`${baseUrl}/api/pos-damkar`).then((r) => r.json());
    assert.ok(posList.length >= 1, "Must have seeded Pos Damkar");
    assert.equal("tipe" in posList[0], false, "Pos Damkar records must no longer carry tipe classification");

    // Create and delete a temporary Pos Damkar without tipe
    const createdPos = await fetch(`${baseUrl}/api/pos-damkar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nama_pos: "Pos Uji Tunggal",
        kecamatan: "Tanjung Karang Pusat",
        lat: -5.419,
        lon: 105.258,
        jumlah_armada: 1,
        kapasitas_air_liter: 5000,
      }),
    });
    assert.equal(createdPos.status, 201, "Creating unified Pos Damkar without tipe should succeed");
    const createdPosData = await createdPos.json();
    assert.equal("tipe" in createdPosData, false);
    const delPosRes = await fetch(`${baseUrl}/api/pos-damkar/${createdPosData.id}`, { method: "DELETE" }).then((r) => r.json());
    assert.equal(delPosRes.deleted, true);

    const baseCov = await fetch(`${baseUrl}/api/coverage/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bufferKm: 3, targetMin: 10 }),
    }).then((r) => r.json());

    assert.equal(baseCov.kecamatan_coverage.length, 20);
    assert.ok(baseCov.summary.buffer_coverage_pct > 0);
    assert.ok(baseCov.summary.isochrone_coverage_pct > 0);
    console.log("Baseline coverage:", baseCov.summary);

    // Lightweight buffer-only endpoint must match full analysis buffer metrics
    const fastBuf = await fetch(`${baseUrl}/api/coverage/buffer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bufferKm: 3 }),
    }).then((r) => r.json());
    assert.equal(fastBuf.bufferKm, 3);
    assert.equal(fastBuf.buffer_coverage_pct, baseCov.summary.buffer_coverage_pct);
    assert.equal(fastBuf.kecamatan_buffer.length, 20);

    // Simulate adding a new Pos Damkar in Tanjung Karang Pusat / Enggal / Rajabasa
    const simCov = await fetch(`${baseUrl}/api/coverage/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bufferKm: 3,
        targetMin: 10,
        simulationStations: [
          { nama_pos: "Simulasi Rajabasa", lat: -5.358349, lon: 105.242016, is_simulasi: true },
        ],
      }),
    }).then((r) => r.json());

    assert.equal(simCov.summary.simulation_count, 1);
    assert.ok(
      simCov.summary.buffer_coverage_pct >= baseCov.summary.buffer_coverage_pct,
      "Adding simulation station should maintain or improve buffer coverage",
    );
    console.log("Simulated coverage:", simCov.summary);

    // Create and delete a temporary kejadian (with required coordinates)
    const created = await fetch(`${baseUrl}/api/kejadian`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tanggal: "2026-11-20",
        kecamatan: "Tanjung Karang Pusat",
        lat: -5.419,
        lon: 105.258,
        penyebab: "Listrik",
        sumber_tipe: "INPUT_WEB",
        petugas_input: "Test Runner",
      }),
    }).then((r) => r.json());
    assert.equal(created.kecamatan, "Tanjung Karang Pusat");
    assert.equal("akurasi_koordinat" in created, false, "akurasi_koordinat classification must be removed");

    const delRes = await fetch(`${baseUrl}/api/kejadian/${created.id}`, { method: "DELETE" }).then((r) => r.json());
    assert.equal(delRes.deleted, true);

    // Negative tests: missing coordinates and out-of-bounds coordinates must be rejected with HTTP 400
    const missingCoordKej = await fetch(`${baseUrl}/api/kejadian`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tanggal: "2026-11-20",
        kecamatan: "Tanjung Karang Pusat",
        penyebab: "Listrik",
      }),
    });
    assert.equal(missingCoordKej.status, 400, "Missing kejadian coordinates must return 400");
    const badKej = await fetch(`${baseUrl}/api/kejadian`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tanggal: "2026-11-20",
        kecamatan: "Tanjung Karang Pusat",
        lat: -6.2,
        lon: 106.8,
        penyebab: "Listrik",
      }),
    });
    assert.equal(badKej.status, 400, "Out-of-bounds kejadian coordinate must return 400");

    const badPos = await fetch(`${baseUrl}/api/pos-damkar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nama_pos: "Pos Luar Kota",
        kecamatan: "Kemiling",
        lat: -5.55,
        lon: 105.1,
      }),
    });
    assert.equal(badPos.status, 400, "Out-of-bounds pos damkar coordinate must return 400");

    const badSim = await fetch(`${baseUrl}/api/coverage/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bufferKm: 3,
        targetMin: 10,
        simulationStations: [{ nama_pos: "Simulasi Luar", lat: -5.55, lon: 105.1, is_simulasi: true }],
      }),
    });
    assert.equal(badSim.status, 400, "Out-of-bounds simulation station must return 400");

    console.log("ALL API & SPATIAL INTEGRATION TESTS PASSED");
  } finally {
    server.close();
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
