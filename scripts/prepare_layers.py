#!/usr/bin/env python3
"""Preprocess BIG RBI 1:50K shapefiles (shapefiles2/) into clean 2D WGS84 GeoJSON layers for Bandar Lampung WebGIS."""

import json
import os
from collections import defaultdict
from osgeo import ogr, osr

ogr.UseExceptions()

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHP3_KEC_PATH = os.path.join(ROOT_DIR, "shapefile3", "Batas_Administrasi_Kecamatan_Bandar_Lampung.shp")
GEOJSON_KEC_PATH = os.path.join(ROOT_DIR, "geojson", "Kota Bandar Lampung-KECAMATAN.geojson")
GEOJSON_JALAN_PATH = os.path.join(ROOT_DIR, "geojson", "JALAN_LN_50K.geojson")
SHP2_DIR = os.path.join(ROOT_DIR, "shapefiles2")
SHP1_DIR = os.path.join(ROOT_DIR, "shapefiles")
OUT_DIR = os.path.join(ROOT_DIR, "data", "processed")

CANONICAL_BY_COMPACT = {
    "BUMIWARAS": ("BUMIWARAS", "Bumi Waras"),
    "ENGGAL": ("ENGGAL", "Enggal"),
    "KEDAMAIAN": ("KEDAMAIAN", "Kedamaian"),
    "KEDATON": ("KEDATON", "Kedaton"),
    "KEMILING": ("KEMILING", "Kemiling"),
    "LABUHANRATU": ("LABUHANRATU", "Labuhan Ratu"),
    "LANGKAPURA": ("LANGKAPURA", "Langkapura"),
    "PANJANG": ("PANJANG", "Panjang"),
    "RAJABASA": ("RAJABASA", "Rajabasa"),
    "SUKABUMI": ("SUKABUMI", "Sukabumi"),
    "SUKARAME": ("SUKARAME", "Sukarame"),
    "TANJUNGKARANGBARAT": ("TANJUNGKARANG BARAT", "Tanjung Karang Barat"),
    "TANJUNGKARANGPUSAT": ("TANJUNGKARANG PUSAT", "Tanjung Karang Pusat"),
    "TANJUNGKARANGTIMUR": ("TANJUNGKARANG TIMUR", "Tanjung Karang Timur"),
    "TANJUNGSENANG": ("TANJUNGSENANG", "Tanjung Senang"),
    "TELUKBETUNGBARAT": ("TELUKBETUNG BARAT", "Teluk Betung Barat"),
    "TELUKBETUNGSELATAN": ("TELUKBETUNG SELATAN", "Teluk Betung Selatan"),
    "TELUKBETUNGTIMUR": ("TELUKBETUNG TIMUR", "Teluk Betung Timur"),
    "TELUKBETUNGUTARA": ("TELUKBETUNG UTARA", "Teluk Betung Utara"),
    "WAYHALIM": ("WAYHALIM", "Way Halim"),
}


def canonical_kec(raw: str) -> tuple[str, str]:
    compact = raw.strip().upper().replace(" ", "")
    if compact in CANONICAL_BY_COMPACT:
        return CANONICAL_BY_COMPACT[compact]
    return raw.strip().upper(), raw.strip().title()


def make_transform(src_epsg: int, dst_epsg: int) -> osr.CoordinateTransformation:
    src = osr.SpatialReference()
    src.ImportFromEPSG(src_epsg)
    src.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)

    dst = osr.SpatialReference()
    dst.ImportFromEPSG(dst_epsg)
    dst.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    return osr.CoordinateTransformation(src, dst)


TO_UTM48S = make_transform(4326, 32748)


def _extract_polygonal(geom: ogr.Geometry) -> ogr.Geometry:
    """Keep only Polygon/MultiPolygon components when MakeValid returns a GeometryCollection."""
    gt = ogr.GT_Flatten(geom.GetGeometryType())
    if gt in (ogr.wkbPolygon, ogr.wkbMultiPolygon):
        return geom
    if gt == ogr.wkbGeometryCollection:
        mp = ogr.Geometry(ogr.wkbMultiPolygon)
        for i in range(geom.GetGeometryCount()):
            sub = geom.GetGeometryRef(i)
            st = ogr.GT_Flatten(sub.GetGeometryType())
            if st == ogr.wkbPolygon:
                mp.AddGeometry(sub.Clone())
            elif st == ogr.wkbMultiPolygon:
                for j in range(sub.GetGeometryCount()):
                    mp.AddGeometry(sub.GetGeometryRef(j).Clone())
        if mp.GetGeometryCount() == 1:
            return mp.GetGeometryRef(0).Clone()
        if mp.GetGeometryCount() > 1:
            return mp
    return geom


def ensure_valid_2d(geom: ogr.Geometry) -> ogr.Geometry:
    g = geom.Clone()
    g.FlattenTo2D()
    if not g.IsValid():
        g = g.MakeValid()
        g.FlattenTo2D()
        g = _extract_polygonal(g)
    return g


def round_coords(obj, decimals: int = 6):
    if isinstance(obj, list):
        if obj and isinstance(obj[0], (int, float)):
            return [round(v, decimals) for v in obj]
        return [round_coords(item, decimals) for item in obj]
    return obj


def geom_to_geojson(geom: ogr.Geometry) -> dict:
    gj = json.loads(geom.ExportToJson())
    if "coordinates" in gj:
        for _ in range(3):
            gj["coordinates"] = round_coords(gj["coordinates"], 6)
            check = ogr.CreateGeometryFromJson(json.dumps(gj))
            if check is None or check.IsValid():
                break
            fixed = ensure_valid_2d(check)
            gj = json.loads(fixed.ExportToJson())
            if "coordinates" not in gj:
                break
    return gj


def area_km2(geom_wgs84: ogr.Geometry) -> float:
    g = geom_wgs84.Clone()
    g.Transform(TO_UTM48S)
    return round(g.GetArea() / 1_000_000.0, 4)


def length_km(geom_wgs84: ogr.Geometry) -> float:
    g = geom_wgs84.Clone()
    g.Transform(TO_UTM48S)
    return round(g.Length() / 1_000.0, 4)


def write_geojson(path: str, features: list[dict], name: str) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    collection = {
        "type": "FeatureCollection",
        "name": name,
        "crs": {"type": "name", "properties": {"name": "urn:ogc:def:crs:OGC:1.3:CRS84"}},
        "features": features,
    }
    with open(path, "w", encoding="utf-8") as fp:
        json.dump(collection, fp, ensure_ascii=False, separators=(",", ":"))


def remove_tiny_holes(geom: ogr.Geometry, min_hole_area_km2: float = 0.005) -> ogr.Geometry:
    """Strip microscopic sliver interior rings produced when unioning adjacent polygons."""

    def _clean_single_poly(poly: ogr.Geometry) -> ogr.Geometry:
        ring_count = poly.GetGeometryCount()
        if ring_count <= 1:
            return poly.Clone()
        cleaned = ogr.Geometry(ogr.wkbPolygon)
        cleaned.AddGeometry(poly.GetGeometryRef(0).Clone())
        for idx in range(1, ring_count):
            ring = poly.GetGeometryRef(idx)
            hole_poly = ogr.Geometry(ogr.wkbPolygon)
            hole_poly.AddGeometry(ring.Clone())
            if area_km2(hole_poly) >= min_hole_area_km2:
                cleaned.AddGeometry(ring.Clone())
        return cleaned

    gtype = ogr.GT_Flatten(geom.GetGeometryType())
    if gtype == ogr.wkbPolygon:
        return ensure_valid_2d(_clean_single_poly(geom))
    if gtype == ogr.wkbMultiPolygon:
        out = ogr.Geometry(ogr.wkbMultiPolygon)
        for idx in range(geom.GetGeometryCount()):
            sub = geom.GetGeometryRef(idx)
            if ogr.GT_Flatten(sub.GetGeometryType()) == ogr.wkbPolygon:
                out.AddGeometry(_clean_single_poly(sub))
        return ensure_valid_2d(out)
    return geom


def build_kecamatan_and_city() -> ogr.Geometry:
    grouped: dict[tuple[str, str], list[ogr.Geometry]] = defaultdict(list)
    kode_map: dict[str, str] = {}

    if os.path.exists(SHP3_KEC_PATH):
        ds = ogr.Open(SHP3_KEC_PATH)
        lyr = ds.GetLayer(0)
        for feat in lyr:
            raw_name = feat.GetField("kecamatan") or feat.GetField("NAMOBJ") or ""
            key = canonical_kec(raw_name)
            geom = ensure_valid_2d(feat.GetGeometryRef())
            grouped[key].append(geom)
            kode_kec = feat.GetField("kode_kec")
            if kode_kec:
                kode_map[key[0]] = str(kode_kec).strip()
        source_label = "shapefile3/Batas_Administrasi_Kecamatan_Bandar_Lampung.shp"
    elif os.path.exists(GEOJSON_KEC_PATH):
        with open(GEOJSON_KEC_PATH, encoding="utf-8") as fp:
            src_gj = json.load(fp)
        for feat in src_gj.get("features", []):
            props = feat.get("properties") or {}
            raw_name = props.get("kecamatan") or props.get("nama") or props.get("NAMOBJ") or ""
            key = canonical_kec(raw_name)
            geom = ensure_valid_2d(ogr.CreateGeometryFromJson(json.dumps(feat["geometry"])))
            grouped[key].append(geom)
            if props.get("kode_kec"):
                kode_map[key[0]] = str(props["kode_kec"]).strip()
        source_label = "geojson/Kota Bandar Lampung-KECAMATAN.geojson"
    else:
        shp_path = os.path.join(SHP2_DIR, "ADMINISTRASI_AR_KECAMATAN.shp")
        ds = ogr.Open(shp_path)
        lyr = ds.GetLayer(0)
        lyr.SetAttributeFilter("WADMKK = 'Kota Bandar Lampung'")
        for feat in lyr:
            raw_name = feat.GetField("NAMOBJ") or feat.GetField("WADMKC") or ""
            key = canonical_kec(raw_name)
            geom = ensure_valid_2d(feat.GetGeometryRef())
            grouped[key].append(geom)
        source_label = "shapefiles2/ADMINISTRASI_AR_KECAMATAN.shp"

    kec_features = []
    city_geom = None

    for idx, (namobj, display_name) in enumerate(sorted(grouped.keys()), start=1):
        geoms = grouped[(namobj, display_name)]
        merged = geoms[0]
        for extra in geoms[1:]:
            merged = merged.Union(extra)
        merged = ensure_valid_2d(merged)

        centroid = merged.Centroid()
        luas = area_km2(merged)

        kec_features.append(
            {
                "type": "Feature",
                "properties": {
                    "id": idx,
                    "kode_kec": kode_map.get(namobj, ""),
                    "namobj": namobj,
                    "nama_kecamatan": display_name,
                    "wadmkk": "Kota Bandar Lampung",
                    "wadmpr": "Lampung",
                    "luas_km2": luas,
                    "centroid_lon": round(centroid.GetX(), 6),
                    "centroid_lat": round(centroid.GetY(), 6),
                },
                "geometry": geom_to_geojson(merged),
            }
        )

        city_geom = merged.Clone() if city_geom is None else city_geom.Union(merged)

    city_geom = remove_tiny_holes(ensure_valid_2d(city_geom))
    city_clip = city_geom.Buffer(0.0005)

    write_geojson(
        os.path.join(OUT_DIR, "kecamatan_bandar_lampung.geojson"),
        kec_features,
        "kecamatan_bandar_lampung",
    )
    write_geojson(
        os.path.join(OUT_DIR, "kota_bandar_lampung.geojson"),
        [
            {
                "type": "Feature",
                "properties": {
                    "nama": "Kota Bandar Lampung",
                    "luas_km2": area_km2(city_geom),
                },
                "geometry": geom_to_geojson(city_geom),
            }
        ],
        "kota_bandar_lampung",
    )
    print(f"Kecamatan processed ({source_label}): {len(kec_features)} features, total area={area_km2(city_geom):.2f} km2")
    return city_clip


def build_kelurahan() -> None:
    shp_path = os.path.join(SHP2_DIR, "ADMINISTRASI_AR_DESAKEL.shp")
    ds = ogr.Open(shp_path)
    lyr = ds.GetLayer(0)
    lyr.SetAttributeFilter("WADMKK = 'Kota Bandar Lampung'")

    features = []
    for idx, feat in enumerate(lyr, start=1):
        geom = ensure_valid_2d(feat.GetGeometryRef())
        _, kec_display = canonical_kec(feat.GetField("WADMKC") or "")
        features.append(
            {
                "type": "Feature",
                "properties": {
                    "id": idx,
                    "kelurahan": (feat.GetField("NAMOBJ") or "").strip(),
                    "kecamatan": kec_display,
                    "luas_km2": area_km2(geom),
                },
                "geometry": geom_to_geojson(geom),
            }
        )

    write_geojson(
        os.path.join(OUT_DIR, "kelurahan_bandar_lampung.geojson"),
        features,
        "kelurahan_bandar_lampung",
    )
    print(f"Kelurahan processed (shapefiles2): {len(features)} features")


def _extract_line_geometry(geom: ogr.Geometry) -> ogr.Geometry | None:
    """Keep only LineString/MultiLineString parts after polygon clipping."""
    gtype = ogr.GT_Flatten(geom.GetGeometryType())
    if gtype == ogr.wkbLineString:
        return geom if geom.GetPointCount() >= 2 else None
    if gtype in (ogr.wkbMultiLineString, ogr.wkbGeometryCollection):
        mline = ogr.Geometry(ogr.wkbMultiLineString)
        for i in range(geom.GetGeometryCount()):
            sub = geom.GetGeometryRef(i)
            sub_type = ogr.GT_Flatten(sub.GetGeometryType())
            if sub_type == ogr.wkbLineString and sub.GetPointCount() >= 2:
                mline.AddGeometry(sub.Clone())
            elif sub_type == ogr.wkbMultiLineString:
                for j in range(sub.GetGeometryCount()):
                    part = sub.GetGeometryRef(j)
                    if part.GetPointCount() >= 2:
                        mline.AddGeometry(part.Clone())
        if mline.GetGeometryCount() == 0:
            return None
        return mline.GetGeometryRef(0).Clone() if mline.GetGeometryCount() == 1 else mline
    return None


def clip_roads(city_clip: ogr.Geometry) -> None:
    excluded_remarks = {"Rel Kereta Api", "Jalan Setapak"}
    excluded_highways = {"footway", "steps", "path"}
    road_features = []

    if os.path.exists(GEOJSON_JALAN_PATH):
        with open(GEOJSON_JALAN_PATH, encoding="utf-8") as fp:
            src_gj = json.load(fp)
        for idx, feat in enumerate(src_gj.get("features", []), start=1):
            props = feat.get("properties") or {}
            remark = str(props.get("REMARK") or props.get("remark") or "Jalan Lain").strip()
            highway = str(props.get("HIGHWAY") or props.get("highway") or "").strip().lower()
            if remark in excluded_remarks or highway in excluded_highways:
                continue
            geom_raw = feat.get("geometry")
            if not geom_raw:
                continue
            geom = ensure_valid_2d(ogr.CreateGeometryFromJson(json.dumps(geom_raw)))
            if not geom.Intersects(city_clip):
                continue
            clipped = geom.Intersection(city_clip)
            if clipped is None or clipped.IsEmpty():
                continue
            clipped = _extract_line_geometry(ensure_valid_2d(clipped))
            if clipped is None:
                continue
            road_features.append(
                {
                    "type": "Feature",
                    "properties": {
                        "id": idx,
                        "nama": str(props.get("NAMRJL") or "").strip(),
                        "highway": highway,
                        "remark": remark,
                        "panjang_km": length_km(clipped),
                    },
                    "geometry": geom_to_geojson(clipped),
                }
            )
        source_label = "geojson/JALAN_LN_50K.geojson"
    else:
        shp_path = os.path.join(SHP2_DIR, "JALAN_LN_50K.shp")
        ds = ogr.Open(shp_path)
        lyr = ds.GetLayer(0)
        lyr.SetSpatialFilter(city_clip)
        for idx, feat in enumerate(lyr, start=1):
            remark = (feat.GetField("REMARK") or "Jalan Lain").strip()
            if remark in excluded_remarks:
                continue
            geom = ensure_valid_2d(feat.GetGeometryRef())
            if not geom.Intersects(city_clip):
                continue
            clipped = geom.Intersection(city_clip)
            if clipped is None or clipped.IsEmpty():
                continue
            clipped = _extract_line_geometry(ensure_valid_2d(clipped))
            if clipped is None:
                continue
            road_features.append(
                {
                    "type": "Feature",
                    "properties": {
                        "id": idx,
                        "remark": remark,
                        "panjang_km": length_km(clipped),
                    },
                    "geometry": geom_to_geojson(clipped),
                }
            )
        source_label = "shapefiles2/JALAN_LN_50K.shp"

    write_geojson(
        os.path.join(OUT_DIR, "jalan_bandar_lampung.geojson"),
        road_features,
        "jalan_bandar_lampung",
    )
    print(f"Jalan clipped ({source_label}): {len(road_features)} features")


def clip_settlements(city_clip: ogr.Geometry) -> None:
    shp_path = os.path.join(SHP2_DIR, "PERMUKIMAN_AR_50K.shp")
    ds = ogr.Open(shp_path)
    lyr = ds.GetLayer(0)
    lyr.SetSpatialFilter(city_clip)

    features = []
    for idx, feat in enumerate(lyr, start=1):
        geom = ensure_valid_2d(feat.GetGeometryRef())
        if not geom.Intersects(city_clip):
            continue
        clipped = geom.Intersection(city_clip)
        if clipped is None or clipped.IsEmpty():
            continue
        clipped = ensure_valid_2d(clipped)
        if clipped.GetArea() <= 0:
            continue
        features.append(
            {
                "type": "Feature",
                "properties": {
                    "id": idx,
                    "remark": (feat.GetField("REMARK") or "Permukiman").strip(),
                    "luas_km2": area_km2(clipped),
                },
                "geometry": geom_to_geojson(clipped),
            }
        )

    write_geojson(
        os.path.join(OUT_DIR, "pemukiman_bandar_lampung.geojson"),
        features,
        "pemukiman_bandar_lampung",
    )
    print(f"Permukiman clipped (shapefiles2): {len(features)} features")


def clip_vital_objects(city_clip: ogr.Geometry) -> None:
    sources = [
        (os.path.join(SHP2_DIR, "SPBU_PT_50K.shp"), "SPBU", False),
        (os.path.join(SHP2_DIR, "INDUSTRI_PT_50K.shp"), "Industri", False),
        (os.path.join(SHP1_DIR, "RUMAHSAKIT_PT_50K.shp"), "Rumah Sakit", False),
        (os.path.join(SHP2_DIR, "RUMAHSAKIT_AR_50K.shp"), "Rumah Sakit", True),
    ]
    features = []
    seen_coords: set[str] = set()
    counter = 1
    for path, kategori, use_centroid in sources:
        if not os.path.exists(path):
            continue
        ds = ogr.Open(path)
        lyr = ds.GetLayer(0)
        for feat in lyr:
            geom = ensure_valid_2d(feat.GetGeometryRef())
            if use_centroid:
                geom = geom.Centroid()
            if not geom.Intersects(city_clip):
                continue
            key = f"{kategori}:{geom.GetX():.4f},{geom.GetY():.4f}"
            if key in seen_coords:
                continue
            seen_coords.add(key)
            nama = (feat.GetField("NAMOBJ") or "").strip() or kategori
            remark = (feat.GetField("REMARK") or "").strip()
            features.append(
                {
                    "type": "Feature",
                    "properties": {
                        "id": counter,
                        "kategori": kategori,
                        "nama": nama,
                        "remark": remark,
                    },
                    "geometry": geom_to_geojson(geom),
                }
            )
            counter += 1

    write_geojson(
        os.path.join(OUT_DIR, "objek_vital_bandar_lampung.geojson"),
        features,
        "objek_vital_bandar_lampung",
    )
    print(f"Objek vital clipped: {len(features)} features")


def main() -> None:
    city_clip = build_kecamatan_and_city()
    clip_roads(city_clip)
    clip_settlements(city_clip)
    clip_vital_objects(city_clip)
    print("Done preprocessing layers into data/processed/")


if __name__ == "__main__":
    main()
