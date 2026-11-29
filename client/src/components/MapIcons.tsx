import L from "leaflet";
import fireStationUrl from "../../../public/icons/fire-station.png";
import fireIconUrl from "../../../public/icons/fire-icon.png";

export type StationIconKind = "POS" | "OFF" | "SIM";

function buildFireIconHtml(size: number): string {
  const filter = "drop-shadow(0 0 1.5px rgba(255,255,255,0.95))";
  return `<div class="map-fire-badge flex items-center justify-center"><img src="${fireIconUrl}" width="${size}" height="${size}" alt="" draggable="false" style="width:${size}px;height:${size}px;object-fit:contain;filter:${filter};display:block;" /></div>`;
}

function buildStationIconHtml(kind: StationIconKind, size: number): string {
  if (kind === "SIM") {
    const inner = size - 6;
    return `<div class="map-marker-badge flex items-center justify-center" style="width:${size}px;height:${size}px;border-radius:9px;border:2px dashed #1b6c80;background:rgba(255,255,255,0.94);padding:2px;"><img src="${fireStationUrl}" width="${inner}" height="${inner}" alt="" draggable="false" style="width:${inner}px;height:${inner}px;object-fit:contain;display:block;" /></div>`;
  }

  const filter =
    kind === "OFF"
      ? "grayscale(100%) opacity(0.55) drop-shadow(0 0 2px rgba(255,255,255,0.95))"
      : "drop-shadow(0 0 2px rgba(255,255,255,0.98)) drop-shadow(0 0 1px rgba(255,255,255,0.98))";

  return `<div class="map-marker-badge flex items-center justify-center"><img src="${fireStationUrl}" width="${size}" height="${size}" alt="" draggable="false" style="width:${size}px;height:${size}px;object-fit:contain;filter:${filter};display:block;" /></div>`;
}

let cachedFireIcon: L.DivIcon | null = null;
export function getFireMarkerIcon(): L.DivIcon {
  if (cachedFireIcon) return cachedFireIcon;

  const size = 28;
  cachedFireIcon = L.divIcon({
    className: "map-marker-wrap",
    html: buildFireIconHtml(size),
    iconSize: [size, size],
    iconAnchor: [size / 2, size - 1],
    popupAnchor: [0, -(size - 2)],
    tooltipAnchor: [0, -(size - 4)],
  });
  return cachedFireIcon;
}

const stationIconCache = new Map<StationIconKind, L.DivIcon>();
export function getStationMarkerIcon(kind: StationIconKind): L.DivIcon {
  const existing = stationIconCache.get(kind);
  if (existing) return existing;

  const size = kind === "POS" ? 36 : kind === "SIM" ? 32 : 30;
  const icon = L.divIcon({
    className: "map-marker-wrap",
    html: buildStationIconHtml(kind, size),
    iconSize: [size, size],
    iconAnchor: [size / 2, size - 4],
    popupAnchor: [0, -(size - 4)],
    tooltipAnchor: [0, -(size - 6)],
  });
  stationIconCache.set(kind, icon);
  return icon;
}

export function FireLegendIcon({ size = 18 }: { size?: number }) {
  return (
    <img
      src={fireIconUrl}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      className="shrink-0 object-contain"
    />
  );
}

export function StationLegendIcon({ kind, size = 18 }: { kind: StationIconKind; size?: number }) {
  if (kind === "SIM") {
    return (
      <span
        aria-hidden="true"
        className="inline-flex shrink-0 items-center justify-center rounded-[5px] border border-dashed border-[#1b6c80] bg-white p-0.5"
        style={{ width: size + 2, height: size + 2 }}
      >
        <img src={fireStationUrl} width={size - 4} height={size - 4} alt="" className="object-contain" />
      </span>
    );
  }
  return (
    <img
      src={fireStationUrl}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      className="shrink-0 object-contain"
      style={kind === "OFF" ? { filter: "grayscale(100%)", opacity: 0.6 } : undefined}
    />
  );
}
