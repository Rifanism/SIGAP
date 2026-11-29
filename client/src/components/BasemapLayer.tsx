import { TileLayer } from "react-leaflet";

const OSM_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

export function BasemapLayer() {
  return (
    <TileLayer
      url={OSM_TILE_URL}
      attribution="&copy; OpenStreetMap contributors"
      maxNativeZoom={19}
      maxZoom={19}
      detectRetina={true}
      keepBuffer={2}
      updateWhenZooming={false}
      updateWhenIdle={false}
      className="osm-crisp-tiles"
    />
  );
}
