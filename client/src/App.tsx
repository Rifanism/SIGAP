import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Database, Lock, LogOut, PanelLeft } from "lucide-react";
import * as turf from "@turf/turf";
import { Toaster, toast } from "sonner";
import { api, setUnauthorizedHandler } from "./api";
import { findKecamatanAtPoint } from "./utils/boundary";
import { clearSnapshotCache, loadSnapshotCache, saveSnapshotCache } from "./utils/snapshotCache";
import { MapView } from "./components/MapView";
import { ControlSidebar } from "./components/ControlSidebar";
import { DataManagerModal } from "./components/DataManagerModal";
import { LoginModal } from "./components/LoginModal";
import type {
  AppMode,
  AuthUser,
  CoverageAnalysisResponse,
  FilterState,
  KecamatanGeoJSON,
  KejadianKebakaran,
  LayerVisibility,
  PickTarget,
  PolygonColorMode,
  PosDamkar,
  RekapBpsRow,
  SimulationStation,
  SystemConfig,
} from "./types";

const DEFAULT_CFG: SystemConfig = {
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

export function App() {
  const [mode, setMode] = useState<AppMode>("analyze");
  const [polygonColorMode, setPolygonColorMode] = useState<PolygonColorMode>("admin");
  const [showLeft, setShowLeft] = useState(true);
  const [managerOpen, setManagerOpen] = useState(false);
  const [adminUser, setAdminUser] = useState<AuthUser | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginReason, setLoginReason] = useState<string | null>(null);

  const [filters, setFilters] = useState<FilterState>({
    tahun: "all",
    bulan: "all",
    penyebab: "all",
    sumber: "all",
  });

  const [layers, setLayers] = useState<LayerVisibility>({
    choropleth: true,
    labels: false,
    kejadianPoints: true,
    heatmapGlow: false,
    posDamkar: true,
    bufferZone: true,
    isochroneRoads: true,
    isochronePolygon: false,
    jalan: false,
    pemukiman: false,
    objekVital: false,
  });

  const [config, setConfig] = useState<SystemConfig>(DEFAULT_CFG);
  const [bufferKm, setBufferKm] = useState<number>(3);
  const [targetMin, setTargetMin] = useState<number>(10);

  const [kecamatanGeo, setKecamatanGeo] = useState<KecamatanGeoJSON | null>(null);
  const [kecamatanVersion, setKecamatanVersion] = useState(0);
  const [kejadianList, setKejadianList] = useState<KejadianKebakaran[]>([]);
  const [posList, setPosList] = useState<PosDamkar[]>([]);
  const [bpsRows, setBpsRows] = useState<RekapBpsRow[]>([]);
  const [coverage, setCoverage] = useState<CoverageAnalysisResponse | null>(null);
  const [coverageVersion, setCoverageVersion] = useState(0);

  const [jalanGeo, setJalanGeo] = useState<GeoJSON.FeatureCollection | null>(null);
  const [kotaGeo, setKotaGeo] = useState<GeoJSON.FeatureCollection | null>(null);
  const [pemukimanGeo, setPemukimanGeo] = useState<GeoJSON.FeatureCollection | null>(null);
  const [objekVitalGeo, setObjekVitalGeo] = useState<GeoJSON.FeatureCollection | null>(null);

  const [disabledPosIds, setDisabledPosIds] = useState<number[]>([]);
  const [simulationStations, setSimulationStations] = useState<SimulationStation[]>([]);
  const [highlightedKecamatan, setHighlightedKecamatan] = useState<string | null>(null);

  const [pickTarget, setPickTarget] = useState<PickTarget>(null);
  const [pickedCoord, setPickedCoord] = useState<{ target: PickTarget; lat: number; lon: number } | null>(null);

  const isDefaultFilters =
    filters.tahun === "all" &&
    filters.bulan === "all" &&
    filters.penyebab === "all" &&
    filters.sumber === "all";

  const loadFilteredSpatialData = useCallback(async () => {
    const [kec, kej] = await Promise.all([api.getKecamatanLayer(filters), api.getKejadian(filters)]);
    setKecamatanGeo(kec);
    setKecamatanVersion((v) => v + 1);
    setKejadianList(kej);
    if (isDefaultFilters) {
      void saveSnapshotCache({ kecamatanGeo: kec, kejadianList: kej });
    }
  }, [filters, isDefaultFilters]);

  const loadMasterData = useCallback(async () => {
    const [cfgRes, posRes, bpsRes, kotaRes] = await Promise.allSettled([
      api.getConfig(),
      api.getPosDamkar(),
      api.getBpsRekap(),
      api.getKotaLayer(),
    ]);
    const cachePatch: Parameters<typeof saveSnapshotCache>[0] = {};
    if (cfgRes.status === "fulfilled") {
      setConfig(cfgRes.value);
      setBufferKm(cfgRes.value.coverage.activeBufferKm);
      setTargetMin(cfgRes.value.coverage.activeTargetMin);
      cachePatch.config = cfgRes.value;
    }
    if (posRes.status === "fulfilled") {
      setPosList(posRes.value);
      cachePatch.posList = posRes.value;
    } else {
      const msg = posRes.reason instanceof Error ? posRes.reason.message : "Gagal memuat Pos Damkar";
      toast.error(`Gagal memuat Pos Damkar (${msg}). Pastikan server backend aktif.`, { duration: 4500 });
    }
    if (bpsRes.status === "fulfilled") {
      setBpsRows(bpsRes.value);
      cachePatch.bpsRows = bpsRes.value;
    }
    if (kotaRes.status === "fulfilled") {
      setKotaGeo(kotaRes.value);
      cachePatch.kotaGeo = kotaRes.value;
    }
    if (Object.keys(cachePatch).length > 0) {
      void saveSnapshotCache(cachePatch);
    }
  }, []);

  const bufferKmRef = useRef(bufferKm);
  bufferKmRef.current = bufferKm;
  const speedsKmhRef = useRef(config.coverage.speedsKmh);
  speedsKmhRef.current = config.coverage.speedsKmh;
  const speedsKey = JSON.stringify(config.coverage.speedsKmh);
  const hasLoadedCoverageRef = useRef(false);
  const lastFetchedCovKeyRef = useRef<string>("");

  const refreshCoverage = useCallback(
    async (force = false) => {
      const reqKey = JSON.stringify({
        t: targetMin,
        sp: speedsKey,
        d: disabledPosIds,
        s: simulationStations,
      });
      if (!force && lastFetchedCovKeyRef.current === reqKey && hasLoadedCoverageRef.current) {
        return;
      }
      lastFetchedCovKeyRef.current = reqKey;

      const res = await api.analyzeCoverage({
        bufferKm: bufferKmRef.current,
        targetMin,
        speedsKmh: speedsKmhRef.current,
        disabledIds: disabledPosIds,
        simulationStations,
      });
      hasLoadedCoverageRef.current = true;
      setCoverage(res);
      setCoverageVersion((v) => v + 1);
      if (disabledPosIds.length === 0 && simulationStations.length === 0) {
        void saveSnapshotCache({ coverage: res });
      }
    },
    [targetMin, speedsKey, disabledPosIds, simulationStations],
  );

  // Instant browser hydration on page refresh / revisit (stale-while-revalidate)
  useEffect(() => {
    let active = true;
    loadSnapshotCache().then((snap) => {
      if (!active || !snap) return;
      if (snap.config) {
        setConfig(snap.config);
        setBufferKm(snap.config.coverage.activeBufferKm);
        setTargetMin(snap.config.coverage.activeTargetMin);
      }
      if (snap.posList) setPosList((prev) => (prev.length === 0 ? snap.posList! : prev));
      if (snap.bpsRows) setBpsRows((prev) => (prev.length === 0 ? snap.bpsRows! : prev));
      if (snap.kotaGeo) setKotaGeo((prev) => prev ?? snap.kotaGeo!);
      if (snap.kecamatanGeo) {
        setKecamatanGeo((prev) => prev ?? snap.kecamatanGeo!);
        setKecamatanVersion((v) => (v === 0 ? 1 : v));
      }
      if (snap.kejadianList) setKejadianList((prev) => (prev.length === 0 ? snap.kejadianList! : prev));
      if (snap.coverage) {
        setCoverage((prev) => {
          if (prev) return prev;
          hasLoadedCoverageRef.current = true;
          return snap.coverage!;
        });
        setCoverageVersion((v) => (v === 0 ? 1 : v));
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    loadMasterData();
  }, [loadMasterData]);

  useEffect(() => {
    api
      .getAuthMe()
      .then((res) => {
        setAdminUser(res.authenticated ? res.user : null);
      })
      .catch(() => {
        setAdminUser(null);
      });

    setUnauthorizedHandler(() => {
      setAdminUser(null);
      setManagerOpen(false);
      setPickTarget(null);
      setLoginReason("Sesi admin berakhir. Silakan masuk kembali.");
      setLoginOpen(true);
    });

    return () => setUnauthorizedHandler(null);
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // ignore network error on logout
    }
    setAdminUser(null);
    setManagerOpen(false);
    setPickTarget(null);
    toast("Keluar dari sesi admin.");
  }, []);

  useEffect(() => {
    loadFilteredSpatialData();
  }, [loadFilteredSpatialData]);

  useEffect(() => {
    if (!lastFetchedCovKeyRef.current) {
      void refreshCoverage();
      return;
    }
    const timer = setTimeout(() => {
      void refreshCoverage();
    }, 80);
    return () => clearTimeout(timer);
  }, [refreshCoverage]);

  // Fast lightweight buffer metrics sync when only bufferKm changes (no Dijkstra, no road redraw)
  useEffect(() => {
    if (!hasLoadedCoverageRef.current) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      api
        .analyzeBuffer(
          {
            bufferKm,
            disabledIds: disabledPosIds,
            simulationStations,
          },
          ctrl.signal,
        )
        .then((bufRes) => {
          const pctMap = new Map(bufRes.kecamatan_buffer.map((k) => [k.nama_kecamatan, k.buffer_pct]));
          setCoverage((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              params: { ...prev.params, bufferKm: bufRes.bufferKm },
              summary: { ...prev.summary, buffer_coverage_pct: bufRes.buffer_coverage_pct },
              kecamatan_coverage: prev.kecamatan_coverage.map((kc) => ({
                ...kc,
                buffer_pct: pctMap.get(kc.nama_kecamatan) ?? kc.buffer_pct,
              })),
            };
          });
        })
        .catch((err) => {
          if (err instanceof DOMException && err.name === "AbortError") return;
        });
    }, 45);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [bufferKm, disabledPosIds, simulationStations]);

  // Lazy-load optional heavy context layers only when enabled
  useEffect(() => {
    if (layers.jalan && !jalanGeo) api.getJalanLayer().then(setJalanGeo);
    if (layers.pemukiman && !pemukimanGeo) api.getPemukimanLayer().then(setPemukimanGeo);
    if (layers.objekVital && !objekVitalGeo) api.getObjekVitalLayer().then(setObjekVitalGeo);
  }, [layers.jalan, layers.pemukiman, layers.objekVital, jalanGeo, pemukimanGeo, objekVitalGeo]);

  const availableYears = useMemo(() => {
    const set = new Set<number>([2023, 2024, 2025, 2026]);
    for (const b of bpsRows) set.add(b.tahun);
    for (const k of kejadianList) set.add(k.tahun);
    return Array.from(set).sort((a, b) => b - a);
  }, [bpsRows, kejadianList]);

  const handleDataChanged = useCallback(async () => {
    await clearSnapshotCache();
    await Promise.all([loadMasterData(), loadFilteredSpatialData()]);
    await refreshCoverage(true);
  }, [loadMasterData, loadFilteredSpatialData, refreshCoverage]);

  const handleMapClickCoordinate = useCallback(
    (lat: number, lon: number) => {
      const check = findKecamatanAtPoint(lat, lon, kecamatanGeo);
      if (!check.valid) {
        toast.error(
          `Koordinat (${lat.toFixed(5)}, ${lon.toFixed(5)}) berada di luar batas Kota Bandar Lampung.`,
          { duration: 4500 },
        );
        return;
      }

      if (pickTarget) {
        setPickedCoord({ target: pickTarget, lat, lon });
        setPickTarget(null);
        setManagerOpen(true);
        toast.success(`Koordinat di Kec. ${check.kecamatan} dipilih.`);
        return;
      }
      if (mode === "simulate") {
        setSimulationStations((prev) => [
          ...prev,
          {
            id: `sim-${Date.now()}`,
            nama_pos: `Pos Simulasi #${prev.length + 1} (${check.kecamatan})`,
            lat,
            lon,
            is_simulasi: true,
          },
        ]);
      }
    },
    [pickTarget, mode, kecamatanGeo],
  );

  const handleSaveSimulationPermanent = useCallback(
    async (sim: SimulationStation) => {
      if (!adminUser) {
        setLoginReason(null);
        setLoginOpen(true);
        return;
      }
      let kecName = "Kota Bandar Lampung";
      if (kecamatanGeo) {
        const pt = turf.point([sim.lon, sim.lat]);
        for (const f of kecamatanGeo.features) {
          if (turf.booleanPointInPolygon(pt, f)) {
            kecName = f.properties.nama_kecamatan;
            break;
          }
        }
      }
      await api.createPosDamkar({
        nama_pos: sim.nama_pos.replace("Simulasi", "Baru"),
        kecamatan: kecName,
        alamat: `Koordinat (${sim.lat.toFixed(5)}, ${sim.lon.toFixed(5)})`,
        lat: sim.lat,
        lon: sim.lon,
        jumlah_armada: 1,
        kapasitas_air_liter: 5000,
        status_aktif: 1,
        catatan: "Ditambahkan dari hasil simulasi What-If",
      });
      setSimulationStations((prev) => prev.filter((s) => s.id !== sim.id));
      await handleDataChanged();
      toast.success(`Pos "${sim.nama_pos.replace("Simulasi", "Baru")}" disimpan ke database.`);
    },
    [adminUser, kecamatanGeo, handleDataChanged],
  );

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--ground)] text-[var(--text)]">
      {/* Top App Bar (part of the L-shaped tinted frame, no rule below) */}
      <header className="flex h-12 shrink-0 items-center justify-between pl-3 pr-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowLeft((v) => !v)}
            title={showLeft ? "Sembunyikan panel kontrol" : "Tampilkan panel kontrol"}
            aria-label="Tampilkan atau sembunyikan panel kontrol"
            aria-expanded={showLeft}
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] transition-[background-color,color,transform] duration-150 active:scale-[0.96] ${
              showLeft
                ? "text-[var(--text)] hover:bg-[var(--active)]"
                : "bg-[var(--surface)] text-[var(--muted)] border border-[var(--border)] hover:border-[var(--control)] hover:text-[var(--text)]"
            }`}
          >
            <PanelLeft className="h-[17px] w-[17px]" strokeWidth={1.7} />
          </button>

          <span aria-hidden="true" className="h-4 w-px shrink-0 bg-[var(--border)]" />

          <div className="flex min-w-0 items-center gap-2">
            {/* Custom cartographic pin + flame brand mark */}
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              className="h-[22px] w-[22px] shrink-0"
              fill="none"
            >
              <path
                d="M12 2.25C7.72 2.25 4.25 5.6 4.25 9.85c0 4.68 4.47 8.98 6.84 11.02a1.42 1.42 0 0 0 1.82 0c2.37-2.04 6.84-6.34 6.84-11.02C19.75 5.6 16.28 2.25 12 2.25Z"
                fill="var(--accent)"
              />
              <path
                d="M12.2 5.9c.2 1.4 2.5 2.5 2.5 4.8a2.7 2.7 0 1 1-5.4 0c0-1 .4-1.9 1.05-2.55.1.9.65 1.3 1.1 1.3.5 0 .7-.5.6-1.35-.07-.75-.03-1.55.15-2.2Z"
                fill="#ffffff"
              />
            </svg>

            <div className="flex min-w-0 items-baseline gap-2">
              <h1 className="truncate text-[15px] font-semibold tracking-[-0.015em] text-[var(--text)]">
                SIGAP
              </h1>
              <span className="hidden truncate text-[12px] font-normal text-[var(--muted)] sm:inline">
                Bandar Lampung
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <nav aria-label="Mode peta" className="flex h-12 items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setMode("analyze");
                setPickTarget(null);
              }}
              aria-current={mode === "analyze" ? "page" : undefined}
              className={`relative flex h-12 items-center px-2.5 text-[13px] transition-colors duration-150 ${
                mode === "analyze"
                  ? "font-semibold text-[var(--text)]"
                  : "font-medium text-[var(--muted)] hover:text-[var(--text)]"
              }`}
            >
              Analisis
              <span
                aria-hidden="true"
                className={`absolute inset-x-2 bottom-0 h-[2px] rounded-full transition-[opacity,transform] duration-150 ${
                  mode === "analyze" ? "scale-x-100 bg-[var(--accent)] opacity-100" : "scale-x-50 bg-transparent opacity-0"
                }`}
              />
            </button>

            <button
              type="button"
              onClick={() => {
                setMode("simulate");
                setPickTarget(null);
              }}
              aria-current={mode === "simulate" ? "page" : undefined}
              className={`relative flex h-12 items-center gap-1.5 px-2.5 text-[13px] transition-colors duration-150 ${
                mode === "simulate"
                  ? "font-semibold text-[var(--text)]"
                  : "font-medium text-[var(--muted)] hover:text-[var(--text)]"
              }`}
            >
              Simulasi
              {simulationStations.length > 0 && (
                <span className="tabular-nums rounded-full bg-[var(--accent-soft)] px-1.5 py-px text-[11px] font-semibold text-[var(--accent)]">
                  {simulationStations.length}
                </span>
              )}
              <span
                aria-hidden="true"
                className={`absolute inset-x-2 bottom-0 h-[2px] rounded-full transition-[opacity,transform] duration-150 ${
                  mode === "simulate" ? "scale-x-100 bg-[var(--accent)] opacity-100" : "scale-x-50 bg-transparent opacity-0"
                }`}
              />
            </button>
          </nav>

          <span aria-hidden="true" className="h-4 w-px bg-[var(--border)]" />

          {adminUser ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setManagerOpen(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface)] px-3 text-[12.5px] font-medium text-[var(--text)] transition-[background-color,border-color,transform] duration-150 hover:border-[var(--control)] hover:bg-[var(--raised)] active:scale-[0.98]"
              >
                <Database className="h-3.5 w-3.5 text-[var(--muted)]" strokeWidth={1.75} />
                <span className="hidden sm:inline">Kelola Data</span>
              </button>
              <button
                type="button"
                onClick={handleLogout}
                title={`Keluar (${adminUser.username})`}
                aria-label="Keluar dari akun admin"
                className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[12px] font-medium text-[var(--muted)] transition-[background-color,border-color,color,transform] duration-150 hover:border-[var(--control)] hover:bg-[var(--raised)] hover:text-[var(--text)] active:scale-[0.98]"
              >
                <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span className="hidden md:inline">Keluar</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setLoginReason(null);
                setLoginOpen(true);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface)] px-3 text-[12.5px] font-medium text-[var(--text)] transition-[background-color,border-color,transform] duration-150 hover:border-[var(--control)] hover:bg-[var(--raised)] active:scale-[0.98]"
            >
              <Lock className="h-3.5 w-3.5 text-[var(--muted)]" strokeWidth={1.75} />
              <span className="hidden sm:inline">Login Admin</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Split Workspace: Framed-sheet L-frame */}
      <main className="flex min-h-0 flex-1 overflow-hidden">
        <ControlSidebar
          open={showLeft}
          onCloseMobile={() => setShowLeft(false)}
          mode={mode}
          filters={filters}
          onChangeFilters={setFilters}
          availableYears={availableYears}
          bufferKm={bufferKm}
          onChangeBufferKm={setBufferKm}
          layers={layers}
          onToggleLayer={(key) => setLayers((prev) => ({ ...prev, [key]: !prev[key] }))}
          posList={posList}
          disabledPosIds={disabledPosIds}
          onTogglePosActiveInSim={(id) =>
            setDisabledPosIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
          }
          simulationStations={simulationStations}
          onResetSimulation={() => {
            setDisabledPosIds([]);
            setSimulationStations([]);
          }}
        />

        <div className={`min-w-0 flex-1 pb-2 pr-2 transition-[padding] duration-200 ${showLeft ? "pl-2 md:pl-0" : "pl-2"}`}>
          <div className="relative h-full w-full overflow-hidden rounded-[var(--radius-sheet)] border border-[var(--border)] bg-[var(--surface)]">
            <MapView
              isAdmin={Boolean(adminUser)}
              polygonColorMode={polygonColorMode}
              onChangePolygonColorMode={setPolygonColorMode}
              mode={mode}
              pickTarget={pickTarget}
              layers={layers}
              kecamatanGeo={kecamatanGeo}
              kecamatanVersion={kecamatanVersion}
              kejadianList={kejadianList}
              posList={posList}
              disabledPosIds={disabledPosIds}
              simulationStations={simulationStations}
              coverage={coverage}
              coverageVersion={coverageVersion}
              bufferKm={bufferKm}
              kotaGeo={kotaGeo}
              jalanGeo={jalanGeo}
              pemukimanGeo={pemukimanGeo}
              objekVitalGeo={objekVitalGeo}
              choroplethCfg={config.choropleth}
              highlightedKecamatan={highlightedKecamatan}
              onMapClickCoordinate={handleMapClickCoordinate}
              onSelectKecamatan={setHighlightedKecamatan}
              onRemoveSimulation={(id) => setSimulationStations((prev) => prev.filter((s) => s.id !== id))}
              onSaveSimulationPermanent={handleSaveSimulationPermanent}
              loadingLayers={!kecamatanGeo || !coverage}
            />
          </div>
        </div>
      </main>

      <DataManagerModal
        open={managerOpen && Boolean(adminUser)}
        adminUsername={adminUser?.username}
        onClose={() => setManagerOpen(false)}
        kecamatanGeo={kecamatanGeo}
        kejadianList={kejadianList}
        posList={posList}
        simulationStations={simulationStations}
        pickedCoord={pickedCoord}
        onRequestPickCoord={(target) => {
          setPickTarget(target);
          setManagerOpen(false);
        }}
        onClearPickedCoord={() => setPickedCoord(null)}
        onDataChanged={handleDataChanged}
        onSaveSimStation={handleSaveSimulationPermanent}
      />

      <LoginModal
        open={loginOpen}
        notice={loginReason}
        onClose={() => {
          setLoginOpen(false);
          setLoginReason(null);
        }}
        onSuccess={(user) => {
          setAdminUser(user);
          setLoginOpen(false);
          setLoginReason(null);
          toast.success(`Masuk sebagai ${user.username}.`);
        }}
      />

      <Toaster
        position="top-center"
        richColors
        duration={3500}
        offset={14}
        style={{ zIndex: 3000 }}
        toastOptions={{
          style: {
            fontFamily: "inherit",
            borderRadius: "10px",
          },
        }}
      />
    </div>
  );
}

export default App;
