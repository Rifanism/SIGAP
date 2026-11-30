import { Router } from "express";
import { getDb } from "../db/database.js";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { validatePointInBandarLampung } from "../services/boundaryValidator.js";
import { analyzeBufferOnly, analyzeCoverage } from "../services/roadNetworkService.js";
import { normalizeKecamatan } from "../utils/kecamatanNormalizer.js";
import type { PosDamkarRecord, SimulationStationInput } from "../types.js";

export const posDamkarRouter = Router();
export const coverageRouter = Router();

posDamkarRouter.get("/", (_req, res, next) => {
  try {
    const db = getDb();
    const rows = db.prepare("SELECT * FROM pos_damkar ORDER BY nama_pos").all();
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

posDamkarRouter.post("/", requireAdmin, (req, res) => {
  const db = getDb();
  const { nama_pos, kecamatan, alamat, lat, lon, jumlah_armada, kapasitas_air_liter, telepon, status_aktif, catatan } =
    req.body;

  if (!nama_pos || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon))) {
    res.status(400).json({ error: "nama_pos, lat, dan lon wajib diisi dengan angka valid." });
    return;
  }

  const check = validatePointInBandarLampung(Number(lat), Number(lon));
  if (!check.valid) {
    res.status(400).json({
      error: `Lokasi Pos Damkar (${lat}, ${lon}) tidak valid: berada di luar batas wilayah Kota Bandar Lampung.`,
    });
    return;
  }

  const norm = normalizeKecamatan(kecamatan);
  const kecName = norm ? norm.displayName : check.nama_kecamatan;

  const result = db
    .prepare(
      `INSERT INTO pos_damkar (nama_pos, kecamatan, alamat, lat, lon, jumlah_armada, kapasitas_air_liter, telepon, status_aktif, catatan, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
    )
    .run(
      String(nama_pos).trim(),
      kecName,
      String(alamat || ""),
      Number(lat),
      Number(lon),
      Number(jumlah_armada ?? 1),
      Number(kapasitas_air_liter ?? 5000),
      String(telepon || ""),
      status_aktif === false || status_aktif === 0 ? 0 : 1,
      String(catatan || ""),
    );

  const created = db.prepare("SELECT * FROM pos_damkar WHERE id = ?").get(result.lastInsertRowid);
  res.status(201).json(created);
});

posDamkarRouter.put("/:id", requireAdmin, (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const existing = db.prepare("SELECT * FROM pos_damkar WHERE id = ?").get(id) as PosDamkarRecord | undefined;
  if (!existing) {
    res.status(404).json({ error: "Pos Damkar tidak ditemukan." });
    return;
  }

  const nextLat = req.body.lat !== undefined ? Number(req.body.lat) : existing.lat;
  const nextLon = req.body.lon !== undefined ? Number(req.body.lon) : existing.lon;
  const check = validatePointInBandarLampung(nextLat, nextLon);
  if (!check.valid) {
    res.status(400).json({
      error: `Lokasi Pos Damkar (${nextLat}, ${nextLon}) tidak valid: berada di luar batas wilayah Kota Bandar Lampung.`,
    });
    return;
  }

  const norm = req.body.kecamatan ? normalizeKecamatan(req.body.kecamatan) : null;
  const kecName = norm ? norm.displayName : req.body.kecamatan ?? existing.kecamatan;

  db.prepare(
    `UPDATE pos_damkar
     SET nama_pos = ?, kecamatan = ?, alamat = ?, lat = ?, lon = ?,
         jumlah_armada = ?, kapasitas_air_liter = ?, telepon = ?, status_aktif = ?, catatan = ?, updated_at = datetime('now')
     WHERE id = ?`,
  ).run(
    req.body.nama_pos ?? existing.nama_pos,
    kecName,
    req.body.alamat ?? existing.alamat,
    nextLat,
    nextLon,
    req.body.jumlah_armada !== undefined ? Number(req.body.jumlah_armada) : existing.jumlah_armada,
    req.body.kapasitas_air_liter !== undefined ? Number(req.body.kapasitas_air_liter) : existing.kapasitas_air_liter,
    req.body.telepon ?? existing.telepon,
    req.body.status_aktif !== undefined ? (req.body.status_aktif ? 1 : 0) : existing.status_aktif,
    req.body.catatan ?? existing.catatan,
    id,
  );

  const updated = db.prepare("SELECT * FROM pos_damkar WHERE id = ?").get(id);
  res.json(updated);
});

posDamkarRouter.delete("/:id", requireAdmin, (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const info = db.prepare("DELETE FROM pos_damkar WHERE id = ?").run(id);
  if (info.changes === 0) {
    res.status(404).json({ error: "Pos Damkar tidak ditemukan." });
    return;
  }
  res.json({ deleted: true, id });
});

function resolveActiveStations(
  disabledIds: number[] = [],
  simulationStations: SimulationStationInput[] = [],
): { error?: string; stations: SimulationStationInput[] } {
  for (const sim of simulationStations) {
    const check = validatePointInBandarLampung(Number(sim.lat), Number(sim.lon));
    if (!check.valid) {
      return {
        error: `Titik simulasi '${sim.nama_pos}' (${sim.lat}, ${sim.lon}) berada di luar batas Kota Bandar Lampung.`,
        stations: [],
      };
    }
  }

  const db = getDb();
  const disabledSet = new Set(disabledIds.map(Number));
  const dbStations = db.prepare("SELECT * FROM pos_damkar WHERE status_aktif = 1").all() as unknown as PosDamkarRecord[];

  const combined: SimulationStationInput[] = [
    ...dbStations
      .filter((s) => !disabledSet.has(s.id))
      .map((s) => ({
        id: s.id,
        nama_pos: s.nama_pos,
        lat: s.lat,
        lon: s.lon,
        is_simulasi: false,
      })),
    ...simulationStations.map((s, idx) => ({
      id: s.id ?? `sim-${idx + 1}`,
      nama_pos: s.nama_pos || `Pos Simulasi #${idx + 1}`,
      lat: Number(s.lat),
      lon: Number(s.lon),
      is_simulasi: true,
    })),
  ];
  return { stations: combined };
}

coverageRouter.post("/analyze", (req, res) => {
  const {
    bufferKm,
    targetMin,
    speedsKmh,
    disabledIds = [],
    simulationStations = [],
  }: {
    bufferKm?: number;
    targetMin?: number;
    speedsKmh?: Record<string, number>;
    disabledIds?: number[];
    simulationStations?: SimulationStationInput[];
  } = req.body ?? {};

  const resolved = resolveActiveStations(disabledIds, simulationStations);
  if (resolved.error) {
    res.status(400).json({ error: resolved.error });
    return;
  }

  const analysis = analyzeCoverage({
    stations: resolved.stations,
    bufferKm: bufferKm !== undefined ? Number(bufferKm) : undefined,
    targetMin: targetMin !== undefined ? Number(targetMin) : undefined,
    speedsKmh,
  });

  res.json(analysis);
});

coverageRouter.post("/buffer", (req, res) => {
  const {
    bufferKm,
    disabledIds = [],
    simulationStations = [],
  }: {
    bufferKm?: number;
    disabledIds?: number[];
    simulationStations?: SimulationStationInput[];
  } = req.body ?? {};

  const resolved = resolveActiveStations(disabledIds, simulationStations);
  if (resolved.error) {
    res.status(400).json({ error: resolved.error });
    return;
  }

  const result = analyzeBufferOnly({
    stations: resolved.stations,
    bufferKm: bufferKm !== undefined ? Number(bufferKm) : undefined,
  });

  res.json(result);
});
