import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import {
  CircleMarker,
  GeoJSON,
  MapContainer,
  Marker,
  Pane,
  Popup,
  Tooltip,
  useMap,
  useMapEvents,
} from "react-leaflet";
import * as turf from "@turf/turf";
import { ChevronDown, RotateCcw, X } from "lucide-react";
import { BasemapLayer } from "./BasemapLayer";
import { IsochroneRoadsTileLayer } from "./IsochroneRoadsTileLayer";
import { BufferZoneLayer } from "./BufferZoneLayer";
import { FireLegendIcon, StationLegendIcon, getFireMarkerIcon, getStationMarkerIcon } from "./MapIcons";
import type {
  AppMode,
  CoverageAnalysisResponse,
  KecamatanGeoJSON,
  KecamatanProperties,
  KejadianKebakaran,
  LayerVisibility,
  PickTarget,
  PolygonColorMode,
  PosDamkar,
  SimulationStation,
  SystemConfig,
} from "../types";
import { buildChoroplethScale, getKecamatanAdminColor } from "../utils/choropleth";
import { simplifyPolygonTopology } from "../utils/topologySimplify";

interface MapViewProps {
  isAdmin: boolean;
  polygonColorMode: PolygonColorMode;
  onChangePolygonColorMode: (mode: PolygonColorMode) => void;
  mode: AppMode;
  pickTarget: PickTarget;
  layers: LayerVisibility;
  kecamatanGeo: KecamatanGeoJSON | null;
  kecamatanVersion: number;
  kotaGeo: GeoJSON.FeatureCollection | null;
  kejadianList: KejadianKebakaran[];
  posList: PosDamkar[];
  disabledPosIds: number[];
  simulationStations: SimulationStation[];
  coverage: CoverageAnalysisResponse | null;
  coverageVersion: number;
  bufferKm: number;
  jalanGeo: GeoJSON.FeatureCollection | null;
  pemukimanGeo: GeoJSON.FeatureCollection | null;
  objekVitalGeo: GeoJSON.FeatureCollection | null;
  choroplethCfg: SystemConfig["choropleth"];
  highlightedKecamatan: string | null;
  mapError: string | null;
  onDismissMapError: () => void;
  onMapClickCoordinate: (lat: number, lon: number) => void;
  onSelectKecamatan: (name: string | null) => void;
  onRemoveSimulation: (id: string) => void;
  onSaveSimulationPermanent: (sim: SimulationStation) => void;
}

const BANDAR_LAMPUNG_FALLBACK_BOUNDS = L.latLngBounds([-5.565, 105.12], [-5.28, 105.41]);

function MapBoundsController({
  kecamatanGeo,
  highlightedKecamatan,
  resetSignal,
}: {
  kecamatanGeo: KecamatanGeoJSON | null;
  highlightedKecamatan: string | null;
  resetSignal: number;
}) {
  const map = useMap();
  const hasFitRef = useRef(false);

  useEffect(() => {
    let cityBounds = BANDAR_LAMPUNG_FALLBACK_BOUNDS;
    let paddedBounds = BANDAR_LAMPUNG_FALLBACK_BOUNDS;

    if (kecamatanGeo && kecamatanGeo.features.length > 0) {
      const [minX, minY, maxX, maxY] = turf.bbox(kecamatanGeo);
      cityBounds = L.latLngBounds([minY, minX], [maxY, maxX]);
      paddedBounds = L.latLngBounds([minY - 0.04, minX - 0.045], [maxY + 0.04, maxX + 0.045]);
    }

    map.setMaxBounds(paddedBounds);
    const fitZoom = map.getBoundsZoom(paddedBounds, false);
    const lockedMinZoom = Math.max(11, Math.min(13, fitZoom));
    map.setMinZoom(lockedMinZoom);
    map.setMaxZoom(18);

    if (!hasFitRef.current) {
      map.fitBounds(cityBounds, { padding: [16, 16] });
      hasFitRef.current = true;
    } else if (map.getZoom() < lockedMinZoom) {
      map.setZoom(lockedMinZoom);
    }
  }, [map, kecamatanGeo]);

  useEffect(() => {
    if (!kecamatanGeo || !highlightedKecamatan) return;
    const targetFeat = kecamatanGeo.features.find((f) => f.properties.nama_kecamatan === highlightedKecamatan);
    if (!targetFeat) return;
    const [minX, minY, maxX, maxY] = turf.bbox(targetFeat);
    map.flyToBounds(L.latLngBounds([minY, minX], [maxY, maxX]), {
      padding: [48, 48],
      duration: 0.45,
      easeLinearity: 0.22,
      maxZoom: 15,
    });
  }, [map, kecamatanGeo, highlightedKecamatan]);

  useEffect(() => {
    if (resetSignal === 0 || !kecamatanGeo || kecamatanGeo.features.length === 0) return;
    const [minX, minY, maxX, maxY] = turf.bbox(kecamatanGeo);
    map.flyToBounds(L.latLngBounds([minY, minX], [maxY, maxX]), {
      padding: [16, 16],
      duration: 0.45,
      easeLinearity: 0.22,
    });
  }, [map, kecamatanGeo, resetSignal]);

  useEffect(() => {
    const container = map.getContainer();
    let rafId = 0;
    let lastW = container.clientWidth;
    let lastH = container.clientHeight;
    const ro = new ResizeObserver(() => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w === lastW && h === lastH) return;
      lastW = w;
      lastH = h;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        map.invalidateSize({ pan: false });
      });
    });
    ro.observe(container);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [map]);

  return null;
}

function MapClickListener({
  enabled,
  onClick,
}: {
  enabled: boolean;
  onClick: (lat: number, lon: number) => void;
}) {
  useMapEvents({
    click(e) {
      if (enabled) {
        onClick(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6)));
      }
    },
  });
  return null;
}

function KecamatanHud({
  subscribeHover,
  highlightedKecamatan,
  kecamatanGeo,
  covMap,
  onResetFocus,
}: {
  subscribeHover: (cb: (name: string | null) => void) => () => void;
  highlightedKecamatan: string | null;
  kecamatanGeo: KecamatanGeoJSON | null;
  covMap: Map<string, CoverageAnalysisResponse["kecamatan_coverage"][number]>;
  onResetFocus: () => void;
}) {
  const [hoveredName, setHoveredName] = useState<string | null>(null);
  const lastFeatRef = useRef<KecamatanGeoJSON["features"][number] | null>(null);

  useEffect(() => subscribeHover(setHoveredName), [subscribeHover]);

  const activeName = hoveredName ?? highlightedKecamatan;
  const feat = useMemo(() => {
    if (!activeName || !kecamatanGeo) return null;
    return kecamatanGeo.features.find((f) => f.properties.nama_kecamatan === activeName) ?? null;
  }, [activeName, kecamatanGeo]);

  if (feat) {
    lastFeatRef.current = feat;
  }

  const visible = Boolean(feat || highlightedKecamatan);
  const displayFeat = feat ?? lastFeatRef.current;
  if (!displayFeat) return null;

  const cov = covMap.get(displayFeat.properties.nama_kecamatan);
  const adminColor = getKecamatanAdminColor(displayFeat.properties.namobj);
  const cases = displayFeat.properties.jumlah_kasus;

  return (
    <div
      aria-hidden={!visible}
      className={[
        "absolute top-3 right-3 z-[950] w-[236px] rounded-[12px] border border-[var(--border)] bg-[var(--surface)]/96 p-3 text-xs text-[var(--text)] transition-[opacity,transform] duration-180 ease-[cubic-bezier(0.22,1,0.36,1)]",
        visible
          ? "pointer-events-auto translate-y-0 opacity-100"
          : "pointer-events-none -translate-y-1.5 opacity-0",
      ].join(" ")}
    >
      <div className="flex items-start justify-between gap-2.5 pb-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 shrink-0 rounded-[3px] border border-black/15"
              style={{ backgroundColor: adminColor }}
            />
            <span className="truncate text-[13.5px] font-semibold leading-tight text-[var(--text)]">
              {displayFeat.properties.nama_kecamatan}
            </span>
          </div>
          <div className="mt-0.5 pl-4 text-[11px] text-[var(--muted)]">
            {hoveredName ? "Kecamatan" : "Wilayah dipilih"} ·{" "}
            <span className="tabular-nums">{displayFeat.properties.luas_km2.toFixed(1)} km²</span>
          </div>
        </div>

        <div className="shrink-0 text-right">
          <div
            className={`tabular-nums text-[17px] font-semibold leading-none ${
              cases > 0 ? "text-[var(--accent)]" : "text-[var(--text)]"
            }`}
          >
            {cases}
          </div>
          <div className="mt-0.5 text-[10.5px] text-[var(--muted)]">kasus</div>
        </div>
      </div>

      {cov && (
        <div className="space-y-1.5 border-t border-[var(--rule)] pt-2 text-[11.5px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--muted)]">Terlayani jalan</span>
            <span className="tabular-nums font-medium text-[#059669]">{cov.isochrone_pct}%</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--muted)]">Blind spot</span>
            <span
              className={`tabular-nums font-medium ${
                cov.blind_spot_pct > 50 ? "text-[#b45309]" : "text-[var(--text)]"
              }`}
            >
              {cov.blind_spot_pct}%
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--muted)]">Pos terdekat</span>
            <span className="tabular-nums truncate font-medium text-[var(--text)]" title={cov.nearest_pos}>
              {cov.nearest_dist_km} km
            </span>
          </div>
        </div>
      )}

      {highlightedKecamatan && (
        <button
          type="button"
          onClick={onResetFocus}
          className="mt-2.5 inline-flex h-7 w-full items-center justify-center gap-1.5 rounded-[7px] border border-[var(--border)] bg-[var(--ground)] text-[11.5px] font-medium text-[var(--text)] transition-colors hover:border-[var(--control)] hover:bg-[var(--raised)]"
        >
          <RotateCcw className="h-3 w-3 text-[var(--muted)]" />
          Reset fokus kota
        </button>
      )}
    </div>
  );
}

export function MapView({
  isAdmin,
  polygonColorMode,
  onChangePolygonColorMode,
  mode,
  pickTarget,
  layers,
  kecamatanGeo,
  kecamatanVersion,
  kotaGeo,
  kejadianList,
  posList,
  disabledPosIds,
  simulationStations,
  coverage,
  coverageVersion,
  bufferKm,
  jalanGeo,
  pemukimanGeo,
  objekVitalGeo,
  choroplethCfg,
  highlightedKecamatan,
  mapError,
  onDismissMapError,
  onMapClickCoordinate,
  onSelectKecamatan,
  onRemoveSimulation,
  onSaveSimulationPermanent,
}: MapViewProps) {
  const [resetSignal, setResetSignal] = useState(0);
  const [legendCollapsed, setLegendCollapsed] = useState(false);

  // Generous 0.5 padding avoids Canvas realloc/redraw on normal panning while eliminating SVG DOM jank.
  // Dedicated panes enforce strict cartographic stacking:
  // fill (400) < isochrone poly (410) < roads (415) < buffer (425) < kecamatan borders (435) < city border (438) < vital/markers (460/600)
  const bgCanvasRenderer = useMemo(() => L.canvas({ padding: 0.5 }), []);
  const kecamatanCanvasRenderer = useMemo(() => L.canvas({ padding: 0.5, tolerance: 4 }), []);
  const coveragePolyRenderer = useMemo(() => L.canvas({ padding: 0.5, pane: "coveragePolyPane" }), []);
  const roadsCanvasRenderer = useMemo(() => L.canvas({ padding: 0.5, pane: "roadsPane" }), []);
  const kecBorderCanvasRenderer = useMemo(() => L.canvas({ padding: 0.5, pane: "adminBorderPane" }), []);
  const cityBorderCanvasRenderer = useMemo(() => L.canvas({ padding: 0.5, pane: "cityBorderPane" }), []);

  // Gap-free shared-arc simplification (~30k -> ~3.5k vertices with identical shared neighbor vertices)
  const displayKecamatanGeo = useMemo(
    () => simplifyPolygonTopology(kecamatanGeo, 0.00006) as KecamatanGeoJSON | null,
    [kecamatanGeo],
  );

  const hoverListenersRef = useRef(new Set<(name: string | null) => void>());
  const subscribeHover = useMemo(
    () => (cb: (name: string | null) => void) => {
      hoverListenersRef.current.add(cb);
      return () => {
        hoverListenersRef.current.delete(cb);
      };
    },
    [],
  );
  const emitHover = (name: string | null) => {
    for (const cb of hoverListenersRef.current) cb(name);
  };

  const highlightedRef = useRef<string | null>(highlightedKecamatan);
  highlightedRef.current = highlightedKecamatan;
  const hoveredKecamatanRef = useRef<string | null>(null);
  const onSelectKecamatanRef = useRef(onSelectKecamatan);
  onSelectKecamatanRef.current = onSelectKecamatan;
  const kecFillLayersRef = useRef(new Map<string, { layer: L.Path; props: KecamatanProperties }>());
  const kecBorderLayersRef = useRef(new Map<string, { layer: L.Path; props: KecamatanProperties }>());

  const covMap = useMemo(() => {
    const map = new Map<string, CoverageAnalysisResponse["kecamatan_coverage"][number]>();
    if (coverage) {
      for (const item of coverage.kecamatan_coverage) {
        map.set(item.nama_kecamatan, item);
      }
    }
    return map;
  }, [coverage]);
  const covMapRef = useRef(covMap);
  covMapRef.current = covMap;

  const { bins, getColor } = useMemo(() => {
    const vals = kecamatanGeo ? kecamatanGeo.features.map((f) => f.properties.jumlah_kasus) : [];
    return buildChoroplethScale(vals, choroplethCfg);
  }, [kecamatanGeo, choroplethCfg]);

  const getPolygonFillStyle = useMemo(
    () =>
      (props: KecamatanProperties | undefined, isSelected: boolean, isHover: boolean): L.PathOptions => {
        const cases = props?.jumlah_kasus ?? 0;
        const fill =
          polygonColorMode === "admin"
            ? getKecamatanAdminColor(props?.namobj || props?.nama_kecamatan || "")
            : getColor(cases);

        const baseOpacity = polygonColorMode === "admin" ? 0.34 : cases > 0 ? 0.6 : 0.3;

        return {
          stroke: false,
          fillColor: fill,
          fillOpacity: isSelected
            ? Math.min(0.72, baseOpacity + 0.2)
            : isHover
              ? Math.min(0.68, baseOpacity + 0.16)
              : baseOpacity,
        };
      },
    [getColor, polygonColorMode],
  );

  const getPolygonFillStyleRef = useRef(getPolygonFillStyle);
  getPolygonFillStyleRef.current = getPolygonFillStyle;

  const getPolygonBorderStyle = useMemo(
    () =>
      (isSelected: boolean, isHover: boolean): L.PathOptions => {
        if (isSelected) {
          return {
            color: "#0f172a",
            weight: 2.9,
            opacity: 1,
            lineJoin: "round",
            lineCap: "round",
            fill: false,
          };
        }
        if (isHover) {
          return {
            color: "#0f172a",
            weight: 2.4,
            opacity: 0.98,
            lineJoin: "round",
            lineCap: "round",
            fill: false,
          };
        }
        return {
          color: "#1e293b",
          weight: 1.5,
          opacity: 0.88,
          lineJoin: "round",
          lineCap: "round",
          fill: false,
        };
      },
    [],
  );
  const getPolygonBorderStyleRef = useRef(getPolygonBorderStyle);
  getPolygonBorderStyleRef.current = getPolygonBorderStyle;

  const kecFillGeoJsonStyle = useCallback(
    (feat?: GeoJSON.Feature) => {
      const props = feat?.properties as KecamatanProperties | undefined;
      const name = props?.nama_kecamatan;
      const isHi = name === highlightedRef.current;
      const isHo = name === hoveredKecamatanRef.current;
      return getPolygonFillStyle(props, isHi, isHo);
    },
    [getPolygonFillStyle],
  );

  const kecBorderGeoJsonStyle = useCallback(
    (feat?: GeoJSON.Feature) => {
      const props = feat?.properties as KecamatanProperties | undefined;
      const name = props?.nama_kecamatan;
      const isHi = name === highlightedRef.current;
      const isHo = name === hoveredKecamatanRef.current;
      return getPolygonBorderStyle(isHi, isHo);
    },
    [getPolygonBorderStyle],
  );

  // Imperatively restyle all 20 kecamatan fills & borders cleanly without unmounting GeoJSON
  useEffect(() => {
    if (!layers.choropleth) {
      kecFillLayersRef.current.clear();
      kecBorderLayersRef.current.clear();
      hoveredKecamatanRef.current = null;
      return;
    }
    for (const [name, entry] of kecFillLayersRef.current.entries()) {
      const isSelected = name === highlightedKecamatan;
      const isHover = name === hoveredKecamatanRef.current;
      entry.layer.setStyle(getPolygonFillStyle(entry.props, isSelected, isHover));
      if (isSelected || isHover) entry.layer.bringToFront();
    }
    for (const [name, entry] of kecBorderLayersRef.current.entries()) {
      const isSelected = name === highlightedKecamatan;
      const isHover = name === hoveredKecamatanRef.current;
      entry.layer.setStyle(getPolygonBorderStyle(isSelected, isHover));
      if (isSelected || isHover) entry.layer.bringToFront();
    }
  }, [layers.choropleth, highlightedKecamatan, getPolygonFillStyle, getPolygonBorderStyle]);

  const { cityOutlineGeo, outerMaskGeo } = useMemo(() => {
    const boundaryFeat = kotaGeo?.features?.[0];
    if (!boundaryFeat || !boundaryFeat.geometry) {
      return { cityOutlineGeo: null, outerMaskGeo: null };
    }
    const geom = boundaryFeat.geometry;
    const holes: number[][][] = [];
    if (geom.type === "Polygon") {
      if (geom.coordinates[0]) holes.push(geom.coordinates[0]);
    } else if (geom.type === "MultiPolygon") {
      for (const poly of geom.coordinates) {
        if (poly[0]) holes.push(poly[0]);
      }
    }
    if (holes.length === 0) {
      return { cityOutlineGeo: null, outerMaskGeo: null };
    }

    const outerBox: number[][] = [
      [104.5, -6.2],
      [106.1, -6.2],
      [106.1, -4.6],
      [104.5, -4.6],
      [104.5, -6.2],
    ];

    const maskFeature: GeoJSON.Feature<GeoJSON.Polygon> = {
      type: "Feature",
      properties: {},
      geometry: {
        type: "Polygon",
        coordinates: [outerBox, ...holes],
      },
    };

    return {
      cityOutlineGeo: boundaryFeat as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
      outerMaskGeo: maskFeature,
    };
  }, [kotaGeo]);

  const simKecamatanLookup = useMemo(() => {
    const map = new Map<string, string>();
    if (!kecamatanGeo) return map;
    for (const sim of simulationStations) {
      const pt = turf.point([sim.lon, sim.lat]);
      let found = "Bandar Lampung";
      for (const feat of kecamatanGeo.features) {
        if (turf.booleanPointInPolygon(pt, feat)) {
          found = feat.properties.nama_kecamatan;
          break;
        }
      }
      map.set(sim.id, found);
    }
    return map;
  }, [kecamatanGeo, simulationStations]);

  const disabledSet = useMemo(() => new Set(disabledPosIds), [disabledPosIds]);
  const activeBufferStations = useMemo(
    () => [
      ...posList
        .filter((p) => p.status_aktif === 1 && !disabledSet.has(p.id))
        .map((p) => ({ lat: p.lat, lon: p.lon })),
      ...simulationStations.map((s) => ({ lat: s.lat, lon: s.lon })),
    ],
    [posList, disabledSet, simulationStations],
  );
  const clickableMap = mode === "simulate" || pickTarget !== null;
  const isAnalyzeInteractive = mode === "analyze" && pickTarget === null;

  return (
    <div className="relative h-full w-full">
      {/* Top-center mode / error banners */}
      {(mode === "simulate" || pickTarget !== null || mapError) && (
        <div className="pointer-events-none absolute top-3 left-1/2 z-[1000] flex -translate-x-1/2 flex-col items-center gap-1.5">
          {(mode === "simulate" || pickTarget !== null) && (
            <div className="pointer-events-auto flex items-center gap-2 rounded-[8px] border border-[#1b6c80]/30 bg-[var(--surface)]/95 px-3 py-1.5 text-xs font-medium text-[var(--text)]">
              <span className="inline-block h-2 w-2 rounded-full bg-[#1b6c80]" />
              {pickTarget === "kejadian"
                ? "Klik di dalam batas Bandar Lampung untuk koordinat kejadian"
                : pickTarget === "pos_damkar"
                  ? "Klik di dalam batas Bandar Lampung untuk titik Pos Damkar"
                  : "Mode Simulasi aktif — klik wilayah kota untuk menempatkan Pos Simulasi"}
            </div>
          )}
          {mapError && (
            <div className="pointer-events-auto flex items-center gap-2 rounded-[8px] border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-medium text-[var(--accent)]">
              <span>{mapError}</span>
              <button
                type="button"
                onClick={onDismissMapError}
                aria-label="Tutup pesan galat"
                className="rounded p-0.5 text-[var(--accent)] hover:bg-[var(--accent)]/10"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      <KecamatanHud
        subscribeHover={subscribeHover}
        highlightedKecamatan={highlightedKecamatan}
        kecamatanGeo={kecamatanGeo}
        covMap={covMap}
        onResetFocus={() => {
          onSelectKecamatan(null);
          setResetSignal((s) => s + 1);
        }}
      />

      <MapContainer
        center={[-5.415, 105.262]}
        zoom={12}
        minZoom={11}
        maxZoom={19}
        preferCanvas={true}
        maxBounds={BANDAR_LAMPUNG_FALLBACK_BOUNDS}
        maxBoundsViscosity={0.45}
        inertia={true}
        inertiaDeceleration={2800}
        zoomAnimation={true}
        fadeAnimation={true}
        markerZoomAnimation={true}
        wheelDebounceTime={25}
        wheelPxPerZoomLevel={75}
        className={`h-full w-full ${clickableMap ? "cursor-crosshair" : ""}`}
        zoomControl={true}
      >
        <MapBoundsController
          kecamatanGeo={kecamatanGeo}
          highlightedKecamatan={highlightedKecamatan}
          resetSignal={resetSignal}
        />
        <MapClickListener enabled={clickableMap} onClick={onMapClickCoordinate} />

        <BasemapLayer />

        {/* Heavy background layers rendered on Canvas */}
        {outerMaskGeo && (
          <GeoJSON
            key={`mask-${kotaGeo?.features?.length ?? 0}`}
            data={outerMaskGeo}
            interactive={false}
            {...({ renderer: bgCanvasRenderer, smoothFactor: 0.5 } as object)}
            style={{
              stroke: false,
              fillColor: "#eef0f3",
              fillOpacity: 0.52,
            }}
          />
        )}

        {layers.pemukiman && pemukimanGeo && (
          <GeoJSON
            key="layer-pemukiman"
            data={pemukimanGeo}
            interactive={false}
            {...({ renderer: bgCanvasRenderer } as object)}
            style={{
              color: "#94a3b8",
              weight: 0.4,
              fillColor: "#cbd5e1",
              fillOpacity: 0.24,
            }}
          />
        )}

        {/* 20 Kecamatan polygon fills rendered on Canvas with shared-arc topology simplification */}
        {layers.choropleth && displayKecamatanGeo && (
          <GeoJSON
            key={`kec-${kecamatanVersion}-${choroplethCfg.mode}-${choroplethCfg.palette}-${layers.labels ? "lbl" : "nolbl"}-${isAnalyzeInteractive ? "int" : "sim"}`}
            data={displayKecamatanGeo}
            {...({ renderer: kecamatanCanvasRenderer, smoothFactor: 0.5 } as object)}
            style={kecFillGeoJsonStyle}
            onEachFeature={(feature, layer) => {
              const p = feature.properties as KecamatanProperties;
              kecFillLayersRef.current.set(p.nama_kecamatan, { layer: layer as L.Path, props: p });

              if (layers.labels) {
                layer.bindTooltip(p.nama_kecamatan, {
                  permanent: true,
                  direction: "center",
                  className: "kec-label-tooltip",
                });
              }

              if (isAnalyzeInteractive) {
                layer.bindPopup(
                  () => {
                    const cov = covMapRef.current.get(p.nama_kecamatan);
                    return `
                  <div style="min-width:215px;font-size:12px;line-height:1.5;color:#131416">
                    <div style="font-weight:600;font-size:13px;border-bottom:1px solid #eceef1;padding-bottom:6px;margin-bottom:6px">
                      Kec. ${p.nama_kecamatan}
                    </div>
                    <div style="display:grid;grid-template-columns:1fr auto;gap:3px 12px;font-variant-numeric:tabular-nums">
                      <span style="color:#5d5f60">Luas wilayah</span><strong>${p.luas_km2.toFixed(2)} km²</strong>
                      <span style="color:#5d5f60">Kasus terpetakan</span><strong style="color:#c4242a">${p.jumlah_kasus}</strong>
                      <span style="color:#5d5f60">Korban jiwa</span><strong>${p.total_korban}</strong>
                      <span style="color:#5d5f60">Kerugian</span><strong>Rp ${p.total_kerugian_juta} jt</strong>
                      ${
                        cov
                          ? `
                        <span style="color:#5d5f60">Terlayani jalan</span><strong style="color:#059669">${cov.isochrone_pct}%</strong>
                        <span style="color:#5d5f60">Cakupan buffer</span><strong style="color:#dc2626">${cov.buffer_pct}%</strong>
                        <span style="color:#5d5f60">Blind spot</span><strong style="color:#b45309">${cov.blind_spot_pct}%</strong>
                        <span style="color:#5d5f60">Pos terdekat</span><strong>${cov.nearest_pos} (${cov.nearest_dist_km} km)</strong>
                      `
                          : ""
                      }
                    </div>
                  </div>
                `;
                  },
                  { autoPan: false },
                );
              }

              layer.on({
                mouseover: (e) => {
                  const target = e.target as L.Path;
                  hoveredKecamatanRef.current = p.nama_kecamatan;
                  const isSelected = p.nama_kecamatan === highlightedRef.current;
                  target.setStyle(getPolygonFillStyleRef.current(p, isSelected, true));
                  target.bringToFront();
                  const borderEntry = kecBorderLayersRef.current.get(p.nama_kecamatan);
                  if (borderEntry) {
                    borderEntry.layer.setStyle(getPolygonBorderStyleRef.current(isSelected, true));
                    borderEntry.layer.bringToFront();
                  }
                  emitHover(p.nama_kecamatan);
                },
                mouseout: (e) => {
                  const target = e.target as L.Path;
                  const wasHovered = hoveredKecamatanRef.current === p.nama_kecamatan;
                  if (wasHovered) {
                    hoveredKecamatanRef.current = null;
                  }
                  const isSelected = p.nama_kecamatan === highlightedRef.current;
                  target.setStyle(getPolygonFillStyleRef.current(p, isSelected, false));
                  if (highlightedRef.current && highlightedRef.current !== p.nama_kecamatan) {
                    kecFillLayersRef.current.get(highlightedRef.current)?.layer.bringToFront();
                  }
                  const borderEntry = kecBorderLayersRef.current.get(p.nama_kecamatan);
                  if (borderEntry) {
                    borderEntry.layer.setStyle(getPolygonBorderStyleRef.current(isSelected, false));
                  }
                  if (highlightedRef.current && highlightedRef.current !== p.nama_kecamatan) {
                    kecBorderLayersRef.current.get(highlightedRef.current)?.layer.bringToFront();
                  }
                  if (wasHovered) {
                    emitHover(null);
                  }
                },
                click: () => {
                  if (isAnalyzeInteractive) {
                    onSelectKecamatanRef.current(p.nama_kecamatan);
                  }
                },
              });
            }}
          />
        )}

        <Pane name="coveragePolyPane" style={{ zIndex: 410, pointerEvents: "none" }}>
          {layers.isochronePolygon &&
            coverage?.isochrone_polygon_geojson &&
            coverage.isochrone_polygon_geojson.features.length > 0 && (
              <GeoJSON
                key={`isopoly-${coverageVersion}`}
                data={coverage.isochrone_polygon_geojson}
                pane="coveragePolyPane"
                interactive={false}
                {...({ renderer: coveragePolyRenderer } as object)}
                style={{
                  color: "#059669",
                  weight: 1.3,
                  opacity: 0.7,
                  fillColor: "#10b981",
                  fillOpacity: 0.1,
                }}
              />
            )}
        </Pane>

        <Pane name="roadsPane" style={{ zIndex: 415, pointerEvents: "none" }}>
          {layers.jalan && jalanGeo && (
            <GeoJSON
              key="layer-jalan"
              data={jalanGeo}
              pane="roadsPane"
              interactive={false}
              {...({ renderer: roadsCanvasRenderer } as object)}
              style={(feat) => {
                const r = feat?.properties?.remark || "";
                const weight =
                  r === "Jalan Tol"
                    ? 1.7
                    : r === "Jalan Arteri"
                      ? 1.35
                      : r === "Jalan Kolektor"
                        ? 1.0
                        : r === "Jalan Lokal"
                          ? 0.75
                          : 0.45;
                const color =
                  r === "Jalan Tol"
                    ? "#1e293b"
                    : r === "Jalan Arteri"
                      ? "#334155"
                      : r === "Jalan Kolektor"
                        ? "#475569"
                        : r === "Jalan Lokal"
                          ? "#64748b"
                          : "#94a3b8";
                const opacity = r === "Jalan Lingkungan" || r === "Jalan Lain" ? 0.35 : 0.55;
                return { color, weight, opacity };
              }}
            />
          )}

          {layers.isochroneRoads &&
            coverage?.isochrone_roads_geojson &&
            coverage.isochrone_roads_geojson.features.length > 0 && (
              <IsochroneRoadsTileLayer
                data={coverage.isochrone_roads_geojson}
                version={coverageVersion}
              />
            )}
        </Pane>

        <Pane name="bufferPane" style={{ zIndex: 425, pointerEvents: "none" }}>
          <BufferZoneLayer
            visible={layers.bufferZone}
            stations={activeBufferStations}
            bufferKm={bufferKm}
          />
        </Pane>

        <Pane name="adminBorderPane" style={{ zIndex: 435, pointerEvents: "none" }}>
          {layers.choropleth && displayKecamatanGeo && (
            <GeoJSON
              key={`kec-border-${kecamatanVersion}`}
              data={displayKecamatanGeo}
              pane="adminBorderPane"
              interactive={false}
              {...({ renderer: kecBorderCanvasRenderer, smoothFactor: 0.5 } as object)}
              style={kecBorderGeoJsonStyle}
              onEachFeature={(feature, layer) => {
                const p = feature.properties as KecamatanProperties;
                kecBorderLayersRef.current.set(p.nama_kecamatan, { layer: layer as L.Path, props: p });
              }}
            />
          )}
        </Pane>

        <Pane name="cityBorderPane" style={{ zIndex: 438, pointerEvents: "none" }}>
          {cityOutlineGeo && (
            <>
              <GeoJSON
                key={`outline-halo-${kotaGeo?.features?.length ?? 0}`}
                data={cityOutlineGeo}
                pane="cityBorderPane"
                interactive={false}
                {...({ renderer: cityBorderCanvasRenderer, smoothFactor: 0.5 } as object)}
                style={{
                  color: "#ffffff",
                  weight: 4.0,
                  fill: false,
                  opacity: 0.78,
                  lineJoin: "round",
                  lineCap: "round",
                }}
              />
              <GeoJSON
                key={`outline-${kotaGeo?.features?.length ?? 0}`}
                data={cityOutlineGeo}
                pane="cityBorderPane"
                interactive={false}
                {...({ renderer: cityBorderCanvasRenderer, smoothFactor: 0.5 } as object)}
                style={{
                  color: "#0f172a",
                  weight: 2.3,
                  fill: false,
                  opacity: 0.92,
                  lineJoin: "round",
                  lineCap: "round",
                }}
              />
            </>
          )}
        </Pane>

        <Pane name="vitalPane" style={{ zIndex: 460, pointerEvents: "none" }}>
          {layers.objekVital &&
            objekVitalGeo?.features.map((feat) => {
              if (feat.geometry.type !== "Point") return null;
              const [lon, lat] = feat.geometry.coordinates;
              const kat = String(feat.properties?.kategori || "");
              const color = kat === "SPBU" ? "#a86f0c" : kat === "Industri" ? "#1b6c80" : "#2f70bb";
              return (
                <CircleMarker
                  key={`vital-${feat.properties?.id}`}
                  center={[lat, lon]}
                  pane="vitalPane"
                  radius={4.5}
                  pathOptions={{ color: "#ffffff", weight: 1.4, fillColor: color, fillOpacity: 0.92 }}
                >
                  <Popup>
                    <div className="text-xs">
                      <div className="font-semibold text-[var(--text)]">{feat.properties?.nama}</div>
                      <div className="text-[var(--muted)]">
                        {kat} • {feat.properties?.remark}
                      </div>
                    </div>
                  </Popup>
                </CircleMarker>
              );
            })}

          {layers.heatmapGlow &&
            kejadianList.map((k) => (
              <CircleMarker
                key={`heat-${k.id}`}
                center={[k.lat, k.lon]}
                pane="vitalPane"
                radius={16}
                interactive={false}
                pathOptions={{
                  stroke: false,
                  fillColor: "#c4242a",
                  fillOpacity: 0.12,
                }}
              />
            ))}
        </Pane>

        {layers.kejadianPoints &&
          kejadianList.map((k) => (
            <Marker key={`kej-${k.id}`} position={[k.lat, k.lon]} icon={getFireMarkerIcon()}>
              <Tooltip direction="top">
                <span className="text-[11.5px] font-medium text-[var(--text)]">
                  {k.kecamatan} · {k.penyebab}
                </span>
              </Tooltip>
              <Popup>
                <div className="min-w-[205px] text-xs leading-relaxed text-[var(--text)]">
                  <div className="mb-1.5 border-b border-[var(--rule)] pb-1 font-semibold">
                    Kebakaran — {k.kecamatan}
                  </div>
                  <div className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11.5px]">
                    <span className="text-[var(--muted)]">Tanggal</span>
                    <span className="tabular-nums font-medium">{k.tanggal}</span>
                    <span className="text-[var(--muted)]">Lokasi</span>
                    <span>{k.alamat || k.kelurahan || "-"}</span>
                    <span className="text-[var(--muted)]">Penyebab</span>
                    <span className="font-medium">
                      {k.penyebab} ({k.objek_terdampak})
                    </span>
                    <span className="text-[var(--muted)]">Sumber</span>
                    <span>
                      {k.sumber_tipe}
                      {k.sumber_judul ? ` — ${k.sumber_judul}` : ""}
                    </span>
                  </div>
                  {k.sumber_url && (
                    <div className="mt-1.5 border-t border-[var(--rule)] pt-1">
                      <a
                        href={k.sumber_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11.5px] font-medium text-[#1b6c80] hover:underline"
                      >
                        Buka referensi sumber
                      </a>
                    </div>
                  )}
                </div>
              </Popup>
            </Marker>
          ))}

        {layers.posDamkar &&
          posList.map((p) => {
            const isOff = p.status_aktif === 0 || disabledSet.has(p.id);
            const icon = getStationMarkerIcon(isOff ? "OFF" : "POS");
            return (
              <Marker
                key={`pos-${p.id}-${isOff ? "off" : "on"}`}
                position={[p.lat, p.lon]}
                icon={icon}
                zIndexOffset={400}
              >
                <Tooltip direction="top">
                  <span className="text-[11.5px] font-semibold text-[var(--text)]">{p.nama_pos}</span>
                </Tooltip>
                <Popup>
                  <div className="min-w-[205px] text-xs leading-relaxed text-[var(--text)]">
                    <div className="mb-1.5 border-b border-[var(--rule)] pb-1 font-semibold">{p.nama_pos}</div>
                    <div className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11.5px]">
                      <span className="text-[var(--muted)]">Kecamatan</span>
                      <span>{p.kecamatan}</span>
                      <span className="text-[var(--muted)]">Alamat</span>
                      <span>{p.alamat || "-"}</span>
                      <span className="text-[var(--muted)]">Armada</span>
                      <span className="tabular-nums font-medium">
                        {p.jumlah_armada} unit · {p.kapasitas_air_liter} L
                      </span>
                      <span className="text-[var(--muted)]">Status</span>
                      <span className={isOff ? "text-[var(--muted)]" : "font-medium text-[#1e7b4f]"}>
                        {isOff ? "Nonaktif / Simulasi off" : "Siaga 24 jam"}
                      </span>
                    </div>
                  </div>
                </Popup>
              </Marker>
            );
          })}

        {simulationStations.map((sim) => (
          <Marker key={sim.id} position={[sim.lat, sim.lon]} icon={getStationMarkerIcon("SIM")} zIndexOffset={450}>
            <Tooltip direction="top">
              <span className="text-[11.5px] font-semibold text-[#1b6c80]">{sim.nama_pos} (Simulasi)</span>
            </Tooltip>
            <Popup>
              <div className="min-w-[200px] text-xs text-[var(--text)]">
                <div className="mb-1 font-semibold text-[#1b6c80]">{sim.nama_pos}</div>
                <div className="text-[var(--muted)]">Kecamatan: {simKecamatanLookup.get(sim.id)}</div>
                <div className="tabular-nums mb-2 text-[11px] text-[var(--muted)]">
                  {sim.lat.toFixed(5)}, {sim.lon.toFixed(5)}
                </div>
                <div className="flex gap-1.5">
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => onSaveSimulationPermanent(sim)}
                      className="rounded-[6px] bg-[#1b6c80] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#155666]"
                    >
                      Simpan ke DB
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onRemoveSimulation(sim.id)}
                    className="rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text)] hover:bg-[var(--raised)]"
                  >
                    Hapus
                  </button>
                </div>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>

      {/* Clean Framed-Sheet Legend */}
      <div className="pointer-events-auto absolute bottom-3 left-3 z-[900] w-[236px] rounded-[12px] border border-[var(--border)] bg-[var(--surface)]/96 text-[11.5px] text-[var(--text)]">
        <button
          type="button"
          onClick={() => setLegendCollapsed((v) => !v)}
          aria-expanded={!legendCollapsed}
          className="flex w-full items-center justify-between px-3 py-2 text-left transition-colors hover:bg-[var(--raised)]/60 rounded-[12px]"
        >
          <span className="text-[12px] font-semibold text-[var(--text)]">Legenda</span>
          <ChevronDown
            className={`h-3.5 w-3.5 text-[var(--muted)] transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              legendCollapsed ? "rotate-180" : "rotate-0"
            }`}
          />
        </button>

        <div
          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            legendCollapsed ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100"
          }`}
        >
          <div className="overflow-hidden">
            <div className="divide-y divide-[var(--rule)] border-t border-[var(--rule)] px-3">
              {layers.choropleth && (
                <div className="py-2.5">
                  <div className="mb-2 flex rounded-[7px] border border-[var(--border)] bg-[var(--ground)] p-0.5 text-[11px] font-medium">
                    <button
                      type="button"
                      onClick={() => onChangePolygonColorMode("admin")}
                      className={`flex-1 rounded-[5px] py-1 transition-colors ${
                        polygonColorMode === "admin"
                          ? "bg-[var(--surface)] text-[var(--text)]"
                          : "text-[var(--muted)] hover:text-[var(--text)]"
                      }`}
                    >
                      Wilayah
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangePolygonColorMode("choropleth")}
                      className={`flex-1 rounded-[5px] py-1 transition-colors ${
                        polygonColorMode === "choropleth"
                          ? "bg-[var(--surface)] text-[var(--text)]"
                          : "text-[var(--muted)] hover:text-[var(--text)]"
                      }`}
                    >
                      Sebaran kasus
                    </button>
                  </div>

                  {polygonColorMode === "admin" ? (
                    <div className="flex items-center gap-2 text-[11px] text-[var(--muted)]">
                      <span className="flex shrink-0 -space-x-1">
                        <span className="inline-block h-2.5 w-2.5 rounded-[2px] border border-slate-500/40 bg-[#efe8dc]" />
                        <span className="inline-block h-2.5 w-2.5 rounded-[2px] border border-slate-500/40 bg-[#dfe8f2]" />
                        <span className="inline-block h-2.5 w-2.5 rounded-[2px] border border-slate-500/40 bg-[#e0ece2]" />
                      </span>
                      <span>Batas kecamatan</span>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-x-2 gap-y-1">
                      {bins.map((b, i) => (
                        <div key={i} className="flex items-center gap-1.5">
                          <span
                            className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px] border border-black/15"
                            style={{ backgroundColor: b.color }}
                          />
                          <span className="tabular-nums truncate text-[11px] text-[var(--text)]">{b.label}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {layers.kejadianPoints && (
                <div className="space-y-1 py-2.5">
                  <div className="text-[11px] font-medium text-[var(--muted)]">Kebakaran</div>
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <FireLegendIcon size={18} />
                    <span>Titik Kebakaran</span>
                  </div>
                </div>
              )}

              {(layers.posDamkar || layers.bufferZone || layers.isochroneRoads || simulationStations.length > 0) && (
                <div className="space-y-1.5 py-2.5">
                  <div className="text-[11px] font-medium text-[var(--muted)]">Pos &amp; jangkauan</div>

                  {layers.posDamkar && (
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <StationLegendIcon kind="POS" size={18} />
                      <span>Pos Damkar</span>
                    </div>
                  )}

                  {simulationStations.length > 0 && (
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <StationLegendIcon kind="SIM" size={16} />
                      <span>Pos Simulasi</span>
                    </div>
                  )}

                  {layers.bufferZone && (
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <svg width="16" height="11" viewBox="0 0 16 11" fill="none" aria-hidden="true" className="shrink-0">
                        <rect
                          x="1"
                          y="1"
                          width="14"
                          height="9"
                          rx="4.5"
                          fill="#dc2626"
                          fillOpacity="0.08"
                          stroke="#dc2626"
                          strokeWidth="1.6"
                          strokeDasharray="3.2 2"
                        />
                      </svg>
                      <span>
                        Radius buffer{" "}
                        <span className="tabular-nums text-[var(--muted)]">
                          ({Number(bufferKm.toFixed(1))} km)
                        </span>
                      </span>
                    </div>
                  )}

                  {layers.isochroneRoads && (
                    <div className="pt-0.5">
                      <div className="mb-1 text-[10.5px] text-[var(--muted)]">Jangkauan jalan (menit)</div>
                      <div className="grid grid-cols-3 gap-1 text-[10.5px] text-[var(--muted)]">
                        <div className="flex items-center gap-1">
                          <span className="inline-block h-[3px] w-3 shrink-0 rounded-full bg-[#059669]" />
                          <span className="tabular-nums font-medium text-[var(--text)]">≤5</span>
                        </div>
                        <div className="flex items-center gap-1">
                          <span className="inline-block h-[2.5px] w-3 shrink-0 rounded-full bg-[#2563eb]" />
                          <span className="tabular-nums font-medium text-[var(--text)]">5–10</span>
                        </div>
                        <div className="flex items-center gap-1">
                          <span className="inline-block h-[2px] w-3 shrink-0 rounded-full bg-[#d97706]" />
                          <span className="tabular-nums font-medium text-[var(--text)]">10–15</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {!layers.choropleth &&
                !layers.kejadianPoints &&
                !layers.posDamkar &&
                !layers.bufferZone &&
                !layers.isochroneRoads &&
                simulationStations.length === 0 && (
                  <div className="py-2.5 text-[11px] text-[var(--muted)]">Semua layer peta sedang nonaktif.</div>
                )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
