import { CircleDashed, Flame, Layers, RotateCcw, Route, ShieldAlert, X } from "lucide-react";
import type { AppMode, FilterState, LayerVisibility, PosDamkar, SimulationStation } from "../types";

interface ControlSidebarProps {
  open: boolean;
  onCloseMobile: () => void;
  mode: AppMode;
  filters: FilterState;
  onChangeFilters: (next: FilterState) => void;
  availableYears: number[];
  bufferKm: number;
  onChangeBufferKm: (km: number) => void;
  layers: LayerVisibility;
  onToggleLayer: (key: keyof LayerVisibility) => void;
  posList: PosDamkar[];
  disabledPosIds: number[];
  onTogglePosActiveInSim: (id: number) => void;
  simulationStations: SimulationStation[];
  onResetSimulation: () => void;
}

const BULAN_OPTIONS = [
  { value: "all", label: "Semua bulan" },
  { value: "1", label: "Januari" },
  { value: "2", label: "Februari" },
  { value: "3", label: "Maret" },
  { value: "4", label: "April" },
  { value: "5", label: "Mei" },
  { value: "6", label: "Juni" },
  { value: "7", label: "Juli" },
  { value: "8", label: "Agustus" },
  { value: "9", label: "September" },
  { value: "10", label: "Oktober" },
  { value: "11", label: "November" },
  { value: "12", label: "Desember" },
];

const BUFFER_PRESETS = [1, 2, 3, 5, 8];

const LAYER_ITEMS: { key: keyof LayerVisibility; label: string; icon: typeof Layers }[] = [
  { key: "choropleth", label: "Wilayah Kecamatan", icon: Layers },
  { key: "kejadianPoints", label: "Titik Kebakaran", icon: Flame },
  { key: "posDamkar", label: "Pos Damkar", icon: ShieldAlert },
  { key: "bufferZone", label: "Radius Buffer", icon: CircleDashed },
  { key: "isochroneRoads", label: "Jangkauan Jalan", icon: Route },
];

export function ControlSidebar({
  open,
  onCloseMobile,
  mode,
  filters,
  onChangeFilters,
  availableYears,
  bufferKm,
  onChangeBufferKm,
  layers,
  onToggleLayer,
  posList,
  disabledPosIds,
  onTogglePosActiveInSim,
  simulationStations,
  onResetSimulation,
}: ControlSidebarProps) {
  const disabledSet = new Set(disabledPosIds);
  const showSimControls = mode === "simulate" || disabledPosIds.length > 0 || simulationStations.length > 0;
  const activePosCount =
    posList.filter((p) => p.status_aktif === 1 && !disabledSet.has(p.id)).length + simulationStations.length;

  const hasActiveFilter = filters.tahun !== "all" || filters.bulan !== "all";
  const activeLayerCount = LAYER_ITEMS.filter((item) => layers[item.key]).length;
  const bufferProgress = ((bufferKm - 1) / (8 - 1)) * 100;

  return (
    <>
      {/* Mobile backdrop */}
      {open && (
        <div
          aria-hidden="true"
          onClick={onCloseMobile}
          className="fixed inset-0 z-[1050] bg-black/25 transition-opacity md:hidden"
        />
      )}

      <aside
        aria-label="Kontrol Peta"
        className={[
          "fixed inset-y-0 left-0 z-[1100] flex h-full flex-col bg-[var(--ground)] transition-[width,opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] md:static md:z-auto",
          open
            ? "w-[260px] translate-x-0 opacity-100 md:w-[256px]"
            : "pointer-events-none w-[260px] -translate-x-full opacity-0 md:w-0 md:translate-x-0 md:overflow-hidden",
        ].join(" ")}
      >
        <div className="flex h-full w-[260px] shrink-0 flex-col overflow-y-auto px-3.5 pt-2 pb-4 md:w-[256px]">
          {/* Mobile drawer header */}
          <div className="mb-3 flex items-center justify-between pt-1 md:hidden">
            <span className="text-[13px] font-semibold text-[var(--text)]">Kontrol Peta</span>
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Tutup panel kontrol"
              className="flex h-7 w-7 items-center justify-center rounded-[var(--radius-control)] text-[var(--muted)] transition-colors hover:bg-[var(--active)] hover:text-[var(--text)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-5">
            {/* 1. Filter Tahun & Bulan */}
            <section>
              <div className="mb-2 flex items-center justify-between px-0.5">
                <h2 className="text-[12px] font-medium text-[var(--muted)]">Filter kejadian</h2>
                <button
                  type="button"
                  disabled={!hasActiveFilter}
                  onClick={() => onChangeFilters({ tahun: "all", bulan: "all", penyebab: "all", sumber: "all" })}
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                    hasActiveFilter
                      ? "text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                      : "cursor-default text-[var(--control)]"
                  }`}
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset
                </button>
              </div>

              <div className="space-y-2 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-2.5">
                <div>
                  <label htmlFor="filter-tahun" className="mb-1 block text-[11px] font-medium text-[var(--muted)]">
                    Tahun
                  </label>
                  <select
                    id="filter-tahun"
                    aria-label="Tahun"
                    value={filters.tahun}
                    onChange={(e) => onChangeFilters({ ...filters, tahun: e.target.value })}
                    className="ui-select tabular-nums h-8 w-full rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--ground)] px-2.5 text-[13px] font-medium text-[var(--text)] transition-colors hover:border-[var(--control)] focus:border-[var(--text)] focus:bg-[var(--surface)] focus:outline-none"
                  >
                    <option value="all">Semua tahun</option>
                    {availableYears.map((y) => (
                      <option key={y} value={String(y)}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="filter-bulan" className="mb-1 block text-[11px] font-medium text-[var(--muted)]">
                    Bulan
                  </label>
                  <select
                    id="filter-bulan"
                    aria-label="Bulan"
                    value={filters.bulan}
                    onChange={(e) => onChangeFilters({ ...filters, bulan: e.target.value })}
                    className="ui-select h-8 w-full rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--ground)] px-2.5 text-[13px] font-medium text-[var(--text)] transition-colors hover:border-[var(--control)] focus:border-[var(--text)] focus:bg-[var(--surface)] focus:outline-none"
                  >
                    {BULAN_OPTIONS.map((b) => (
                      <option key={b.value} value={b.value}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </section>

            {/* 2. Radius Buffer */}
            <section>
              <div className="mb-2 flex items-baseline justify-between px-0.5">
                <h2 className="text-[12px] font-medium text-[var(--muted)]">Radius buffer</h2>
                <span className="tabular-nums text-[13px] font-medium text-[var(--text)]">
                  {bufferKm.toFixed(1)} <span className="text-[11px] font-normal text-[var(--muted)]">km</span>
                </span>
              </div>

              <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-3">
                <div className="relative flex h-[18px] items-center">
                  <div className="pointer-events-none absolute inset-x-0 h-1 overflow-hidden rounded-full bg-[var(--rule)]">
                    <div
                      className="h-full rounded-full bg-[var(--text)] transition-[width] duration-75"
                      style={{ width: `${bufferProgress}%` }}
                    />
                  </div>
                  <input
                    type="range"
                    aria-label="Radius Buffer (km)"
                    min={1}
                    max={8}
                    step={0.1}
                    value={bufferKm}
                    onChange={(e) => onChangeBufferKm(Number(e.target.value))}
                    className="ui-range relative z-10 block w-full"
                  />
                </div>

                <div className="mt-2.5 grid grid-cols-5 gap-1">
                  {BUFFER_PRESETS.map((preset) => {
                    const active = bufferKm === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => onChangeBufferKm(preset)}
                        className={`tabular-nums rounded-[5px] py-1 text-center text-[11px] transition-colors ${
                          active
                            ? "bg-[var(--active)] font-medium text-[var(--text)]"
                            : "text-[var(--muted)] hover:bg-[var(--raised)] hover:text-[var(--text)]"
                        }`}
                      >
                        {preset} km
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* 3. Layer Peta */}
            <section>
              <div className="mb-2 flex items-center justify-between px-0.5">
                <h2 className="text-[12px] font-medium text-[var(--muted)]">Layer peta</h2>
                <span className="tabular-nums text-[11px] text-[var(--muted)]">
                  {activeLayerCount}/{LAYER_ITEMS.length}
                </span>
              </div>

              <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] divide-y divide-[var(--rule)]">
                {LAYER_ITEMS.map(({ key, label, icon: Icon }) => {
                  const active = layers[key];
                  return (
                    <button
                      key={key}
                      type="button"
                      role="switch"
                      aria-checked={active}
                      onClick={() => onToggleLayer(key)}
                      className="flex w-full items-center justify-between px-3 py-2.5 text-left transition-colors hover:bg-[var(--raised)]/70 focus-visible:bg-[var(--raised)] focus-visible:outline-none"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Icon
                          className={`h-4 w-4 shrink-0 transition-colors ${
                            active ? "text-[var(--text)]" : "text-[var(--muted)]/60"
                          }`}
                          strokeWidth={1.65}
                        />
                        <span
                          className={`truncate text-[13px] transition-colors ${
                            active ? "font-medium text-[var(--text)]" : "font-normal text-[var(--muted)]"
                          }`}
                        >
                          {label}
                        </span>
                      </span>

                      <span
                        aria-hidden="true"
                        className={`relative ml-2 inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full transition-colors duration-150 ${
                          active ? "bg-[var(--text)]" : "bg-[var(--control)]"
                        }`}
                      >
                        <span
                          className={`inline-block h-[14px] w-[14px] rounded-full bg-[var(--surface)] transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                            active ? "translate-x-[16px]" : "translate-x-[2px]"
                          }`}
                        />
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Conditional Simulation Controls (only visible in What-If mode) */}
            {showSimControls && (
              <section>
                <div className="mb-2 flex items-center justify-between px-0.5">
                  <h2 className="text-[12px] font-medium text-[var(--muted)]">
                    Pos simulasi <span className="tabular-nums">({activePosCount})</span>
                  </h2>
                  {(disabledPosIds.length > 0 || simulationStations.length > 0) && (
                    <button
                      type="button"
                      onClick={onResetSimulation}
                      className="text-[11px] font-medium text-[var(--accent)] hover:underline"
                    >
                      Reset
                    </button>
                  )}
                </div>

                <div className="max-h-40 space-y-0.5 overflow-y-auto rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-1.5 text-[12px]">
                  {posList.map((p) => {
                    const dbActive = p.status_aktif === 1;
                    const checked = dbActive && !disabledSet.has(p.id);
                    return (
                      <label
                        key={p.id}
                        className="flex cursor-pointer items-center justify-between rounded-[6px] px-2 py-1.5 transition-colors hover:bg-[var(--raised)]"
                      >
                        <span className={`truncate pr-2 ${checked ? "text-[var(--text)]" : "text-[var(--muted)] line-through"}`}>
                          {p.nama_pos}
                        </span>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!dbActive}
                          onChange={() => onTogglePosActiveInSim(p.id)}
                          className="accent-[var(--text)]"
                        />
                      </label>
                    );
                  })}
                  {simulationStations.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between rounded-[6px] bg-[var(--accent-soft)] px-2 py-1 text-[var(--accent)]"
                    >
                      <span className="truncate font-medium">{s.nama_pos}</span>
                      <span className="tabular-nums text-[11px]">SIM</span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
