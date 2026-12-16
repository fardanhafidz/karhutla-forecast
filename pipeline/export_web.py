"""Export model inference outputs to the frontend static JSON/GeoJSON/PNG contract."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image
from scipy import ndimage

# Kabupaten reference centroids grouped by province_id (from BPS/GADM Kalimantan)
PROVINCE_SHORT = {
    "61": "Kalbar",
    "62": "Kalteng",
    "63": "Kalsel",
    "64": "Kaltim",
    "65": "Kaltara",
}

KABS: dict[str, list[tuple[str, str, float, float]]] = {
    "61": [
        ("6101", "Kab. Sambas", 109.4, 1.45),
        ("6102", "Kab. Bengkayang", 109.7, 0.95),
        ("6103", "Kab. Landak", 109.9, 0.35),
        ("6104", "Kab. Mempawah", 109.15, 0.3),
        ("6105", "Kab. Sanggau", 110.6, 0.5),
        ("6106", "Kab. Ketapang", 110.5, -1.7),
        ("6107", "Kab. Sintang", 112.2, 0.3),
        ("6108", "Kab. Kapuas Hulu", 113.2, 1.0),
        ("6109", "Kab. Sekadau", 110.95, -0.1),
        ("6110", "Kab. Melawi", 111.7, -0.7),
        ("6111", "Kab. Kayong Utara", 109.9, -1.1),
        ("6112", "Kab. Kubu Raya", 109.55, -0.5),
    ],
    "62": [
        ("6201", "Kab. Kotawaringin Barat", 111.7, -2.5),
        ("6202", "Kab. Kotawaringin Timur", 113.0, -2.3),
        ("6203", "Kab. Kapuas", 114.3, -3.0),
        ("6204", "Kab. Barito Selatan", 114.8, -1.9),
        ("6205", "Kab. Barito Utara", 114.4, -1.2),
        ("6206", "Kab. Sukamara", 111.2, -2.8),
        ("6207", "Kab. Lamandau", 111.3, -1.7),
        ("6208", "Kab. Seruyan", 112.2, -2.4),
        ("6209", "Kab. Katingan", 112.8, -1.4),
        ("6210", "Kab. Gunung Mas", 113.6, -1.7),
        ("6211", "Kab. Pulang Pisau", 114.0, -2.5),
        ("6212", "Kab. Barito Timur", 115.2, -2.1),
        ("6213", "Kab. Murung Raya", 113.6, -0.8),
    ],
    "63": [
        ("6301", "Kab. Tanah Laut", 114.85, -3.8),
        ("6302", "Kab. Kotabaru", 116.0, -2.9),
        ("6303", "Kab. Banjar", 115.0, -3.3),
        ("6304", "Kab. Barito Kuala", 114.6, -3.0),
        ("6305", "Kab. Tapin", 115.1, -2.9),
        ("6306", "Kab. Hulu Sungai Selatan", 115.3, -2.7),
        ("6307", "Kab. Hulu Sungai Tengah", 115.45, -2.55),
        ("6308", "Kab. Hulu Sungai Utara", 115.15, -2.4),
        ("6309", "Kab. Tabalong", 115.4, -1.95),
        ("6310", "Kab. Tanah Bumbu", 115.7, -3.4),
        ("6311", "Kab. Balangan", 115.55, -2.25),
    ],
    "64": [
        ("6401", "Kab. Paser", 116.1, -1.8),
        ("6402", "Kab. Kutai Barat", 115.6, -0.4),
        ("6403", "Kab. Kutai Kartanegara", 116.8, -0.5),
        ("6404", "Kab. Kutai Timur", 117.4, 0.9),
        ("6405", "Kab. Berau", 117.3, 1.9),
        ("6409", "Kab. Penajam Paser Utara", 116.6, -1.2),
        ("6411", "Kab. Mahakam Ulu", 114.9, 0.9),
    ],
    "65": [
        ("6501", "Kab. Malinau", 116.0, 2.9),
        ("6502", "Kab. Bulungan", 117.3, 2.85),
        ("6503", "Kab. Nunukan", 116.6, 4.0),
        ("6504", "Kab. Tana Tidung", 117.0, 3.45),
    ],
}

LC_LABELS = [
    "Hutan Primer / Sekunder",  # 0: forest
    "Sabana Berkayu",           # 1: woody_sav
    "Sabana / Padang",          # 2: savanna
    "Semak Belukar",            # 3: shrub_grass
    "Lahan Basah / Gambut",     # 4: wetland
    "Pertanian / Perkebunan",   # 5: crop
    "Permukiman",               # 6: urban
    "Lainnya / Air",            # 7: water_other
]

MONTHS_ID = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember",
]

LEVEL_RANK = {"rendah": 0, "waspada": 1, "siaga": 2, "awas": 3}


def cell_id(r: int, c: int) -> str:
    return f"r{r:02d}c{c:02d}"


def _point_in_ring(x: float, y: float, ring: list[list[float]]) -> bool:
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < ((xj - xi) * (y - yi)) / ((yj - yi) or 1e-12) + xi:
            inside = not inside
        j = i
    return inside


def _point_in_geom(x: float, y: float, geom: dict[str, Any]) -> bool:
    gtype = geom["type"]
    coords = geom["coordinates"]
    if gtype == "Polygon":
        return _point_in_ring(x, y, coords[0])
    if gtype == "MultiPolygon":
        return any(_point_in_ring(x, y, poly[0]) for poly in coords)
    return False


def _nearest_prov(x: float, y: float, prov_centroids: list[tuple[str, str, float, float]]) -> tuple[str, str]:
    best = min(prov_centroids, key=lambda item: (item[2] - x) ** 2 + (item[3] - y) ** 2)
    return best[0], best[1]


def _geom_centroid(geom: dict[str, Any]) -> tuple[float, float]:
    pts = geom["coordinates"][0] if geom["type"] == "Polygon" else geom["coordinates"][0][0]
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return float(sum(xs) / len(xs)), float(sum(ys) / len(ys))


def fmt_date_id(iso_date: str) -> str:
    y, m, d = [int(p) for p in iso_date.split("-")]
    return f"{d} {MONTHS_ID[m - 1]} {y}"


def fmt_range_id(a: str, b: str) -> str:
    ya, ma, da = [int(p) for p in a.split("-")]
    yb, mb, db = [int(p) for p in b.split("-")]
    if ya == yb and ma == mb:
        return f"{da} \u2013 {db} {MONTHS_ID[mb - 1]} {yb}"
    if ya == yb:
        return f"{da} {MONTHS_ID[ma - 1]} \u2013 {db} {MONTHS_ID[mb - 1]} {yb}"
    return f"{fmt_date_id(a)} \u2013 {fmt_date_id(b)}"


def build_grid_geojson(
    bundle: Any,
    regions_path: Path,
    out_path: Path,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """
    Generate public/data/grid.geojson aligned with the exact model 33x36 patch grid
    and assign province/kabupaten using public/data/regions.geojson.
    """
    regions = json.loads(regions_path.read_text("utf-8"))
    prov_feats = regions["features"]
    prov_centroids = [
        (f["properties"]["region_id"], f["properties"]["name"], *_geom_centroid(f["geometry"]))
        for f in prov_feats
    ]

    a_lon, _, west, _, e_lat, north = [float(x) for x in bundle.geo["transform"]]
    ps = bundle.patch
    ph, pw = bundle.PH, bundle.PW
    H, W = bundle.H, bundle.W
    pad_h, pad_w = ph * ps - H, pw * ps - W

    # Peat and dominant land cover from static_2026
    peat_arr = np.pad(bundle.static_2026[0].astype(np.float32), [(0, pad_h), (0, pad_w)])
    lc_stack = np.pad(bundle.static_2026[3:11].astype(np.float32), [(0, 0), (0, pad_h), (0, pad_w)])
    land_arr = np.pad(bundle.land.astype(np.float32), [(0, pad_h), (0, pad_w)])

    features: list[dict[str, Any]] = []
    meta_cells: list[dict[str, Any]] = []

    for r in range(ph):
        for c in range(pw):
            ys = slice(r * ps, (r + 1) * ps)
            xs = slice(c * ps, (c + 1) * ps)
            l_sub = land_arr[ys, xs]
            land_frac = float(l_sub.mean())
            if land_frac < 0.25:
                continue

            lon0 = west + c * ps * a_lon
            lon1 = west + min((c + 1) * ps, W) * a_lon
            lat1 = north + r * ps * e_lat  # e_lat is negative
            lat0 = north + min((r + 1) * ps, H) * e_lat
            cx = 0.5 * (lon0 + lon1)
            cy = 0.5 * (lat0 + lat1)

            prov_id, prov_name = None, None
            for pf in prov_feats:
                if _point_in_geom(cx, cy, pf["geometry"]):
                    prov_id = pf["properties"]["region_id"]
                    prov_name = pf["properties"]["name"]
                    break
            if prov_id is None:
                # Try sub-grid sample points inside the patch before nearest fallback
                found = False
                for fy in (0.25, 0.75):
                    for fx in (0.25, 0.75):
                        sx = lon0 + fx * (lon1 - lon0)
                        sy = lat0 + fy * (lat1 - lat0)
                        for pf in prov_feats:
                            if _point_in_geom(sx, sy, pf["geometry"]):
                                prov_id = pf["properties"]["region_id"]
                                prov_name = pf["properties"]["name"]
                                found = True
                                break
                        if found:
                            break
                    if found:
                        break
            if prov_id is None:
                prov_id, prov_name = _nearest_prov(cx, cy, prov_centroids)

            kab = min(
                KABS[prov_id],
                key=lambda k: (k[2] - cx) ** 2 + (k[3] - cy) ** 2,
            )

            valid_n = max(float(l_sub.sum()), 1.0)
            peat_pct = round(float((peat_arr[ys, xs] * l_sub).sum() / valid_n), 2)
            lc_counts = [(float((lc_stack[g, ys, xs] * l_sub).sum()), g) for g in range(8)]
            dom_g = max(lc_counts, key=lambda t: t[0])[1]
            lc_name = (
                "Hutan Lahan Gambut"
                if peat_pct >= 0.45 and dom_g == 0
                else "Semak Belukar Gambut"
                if peat_pct >= 0.35 and dom_g == 3
                else LC_LABELS[dom_g]
            )

            cid = cell_id(r, c)
            cell_info = {
                "cell_id": cid,
                "row": r,
                "col": c,
                "province_id": prov_id,
                "province": prov_name,
                "kabupaten_id": kab[0],
                "kabupaten": kab[1],
                "peat_pct": peat_pct,
                "land_cover": lc_name,
            }
            meta_cells.append(cell_info)
            features.append(
                {
                    "type": "Feature",
                    "properties": cell_info,
                    "geometry": {
                        "type": "Polygon",
                        "coordinates": [
                            [
                                [round(lon0, 5), round(lat1, 5)],
                                [round(lon1, 5), round(lat1, 5)],
                                [round(lon1, 5), round(lat0, 5)],
                                [round(lon0, 5), round(lat0, 5)],
                                [round(lon0, 5), round(lat1, 5)],
                            ]
                        ],
                    },
                }
            )

    fc = {"type": "FeatureCollection", "features": features}
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(fc, separators=(",", ":")), "utf-8")
    return fc, meta_cells


def render_core_1km_png(
    bundle: Any,
    zone_p: np.ndarray,
    cnn_raw: np.ndarray,
    out_png: Path,
) -> int:
    """
    Render genuine 1 km core-zone RGBA PNG matching MapLibre image coordinates.
    Returns count of active 1 km core pixels.
    """
    H, W = bundle.H, bundle.W
    ps = bundle.patch
    rawan_patch = zone_p >= bundle.threshold_rawan
    rawan_px = np.repeat(np.repeat(rawan_patch, ps, 0), ps, 1)[:H, :W]
    core = rawan_px & (cnn_raw >= bundle.threshold_pix) & bundle.land
    n_core = int(core.sum())

    # Slight 3x3 dilation (matching notebook §7 figure 4) for crisp map readability
    core_vis = ndimage.maximum_filter(core.astype(np.uint8), size=3) > 0
    zone_px = np.repeat(np.repeat(zone_p, ps, 0), ps, 1)[:H, :W]

    rgba = np.zeros((H, W, 4), dtype=np.uint8)
    awas_mask = core_vis & (zone_px >= bundle.awas_min)
    siaga_mask = core_vis & ~awas_mask

    rgba[siaga_mask] = [234, 88, 12, 225]
    rgba[awas_mask] = [220, 38, 38, 240]

    # Downsample 2x cleanly to keep PNG lightweight (~10-30 KB) while staying ~2km sharp
    img = Image.fromarray(rgba, mode="RGBA").resize(
        (W // 2, H // 2), resample=Image.Resampling.BILINEAR
    )
    out_png.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_png, format="PNG", optimize=True)
    return n_core


def classify_dynamics(sparkline: list[float], scale: str) -> tuple[str, str, float, int]:
    """
    Classify trend dynamics with deadzone anti-noise, rapid-escalation onset detection,
    and 2-period consecutive rise persistence.
    Returns (kind, TrendDirection['naik'|'turun'|'tetap'], delta, rel_pct).
    """
    cfg = {
        "regional": (3.0, 0.12),
        "province": (1.5, 0.12),
        "kabupaten": (0.6, 0.15),
    }[scale]
    min_delta, min_rel = cfg
    n = len(sparkline)
    now = sparkline[-1] if n >= 1 else 0.0
    prev = sparkline[-2] if n >= 2 else now
    prev2 = sparkline[-3] if n >= 3 else prev

    delta = now - prev
    rel = delta / max(prev, 1.0)
    rel_pct = round(rel * 100)

    two_step_rising = (
        n >= 3
        and now > prev
        and prev > prev2
        and (now - prev2) >= min_delta
        and ((now - prev2) / max(prev2, 1.0)) >= min_rel
    )

    if delta >= 2 * min_delta and (rel >= 0.45 or (scale == "regional" and delta >= 25.0)):
        return "melonjak", "naik", delta, rel_pct
    if (delta >= min_delta and rel >= min_rel) or two_step_rising:
        return "meningkat", "naik", delta, rel_pct
    if delta <= -2 * min_delta and rel <= -0.35:
        return "mereda", "turun", delta, rel_pct
    if delta <= -min_delta and rel <= -min_rel:
        return "menurun", "turun", delta, rel_pct
    return "stabil", "tetap", delta, rel_pct


def classify_kab_level(n_awas: int, n_siaga: int, n_waspada: int, expected_cells: float) -> str:
    if n_awas >= 1 or n_siaga >= 3:
        return "awas"
    if n_siaga >= 1 or expected_cells >= 2.5:
        return "siaga"
    if n_waspada >= 2 or expected_cells >= 0.8:
        return "waspada"
    return "rendah"


def classify_prov_level(
    n_awas: int, n_siaga: int, n_waspada: int, expected_cells: float, total_cells: int
) -> str:
    kritis = n_awas + n_siaga
    awas_pct = n_awas / max(total_cells, 1)
    kritis_pct = kritis / max(total_cells, 1)
    if n_awas >= 5 or (awas_pct >= 0.08 and n_awas >= 2) or (kritis >= 15 and n_awas >= 2):
        return "awas"
    if n_awas >= 2 or kritis >= 4 or (kritis_pct >= 0.05 and kritis >= 2):
        return "siaga"
    if kritis >= 1 or (n_waspada >= 3 and expected_cells >= 1.5):
        return "waspada"
    return "rendah"


def classify_regional_level(
    prov_levels: list[str], total_awas: int, total_kritis: int, total_expected: float
) -> str:
    n_prov_awas = sum(1 for l in prov_levels if l == "awas")
    n_prov_siaga = sum(1 for l in prov_levels if l == "siaga")
    n_prov_waspada = sum(1 for l in prov_levels if l == "waspada")
    if n_prov_awas >= 2 or total_awas >= 15 or total_kritis >= 40:
        return "awas"
    if n_prov_awas >= 1 or n_prov_siaga >= 2 or total_kritis >= 10:
        return "siaga"
    if total_kritis >= 1 or total_expected >= 12.0 or n_prov_waspada >= 2:
        return "waspada"
    return "rendah"


def build_regions_and_bulletin(
    grid_cells: list[dict[str, Any]],
    cell_records: list[dict[str, Any]],
    period_meta: dict[str, Any],
    n_fire_in: int,
    out_dir: Path,
) -> tuple[list[dict[str, Any]], dict[str, Any], float]:
    """Compute and write regions.json and bulletin.json using shared multi-scale warning rules."""
    meta_by_id = {m["cell_id"]: m for m in grid_cells}
    rows_by_id: dict[str, dict[str, Any]] = {}
    driver_freq: dict[str, int] = {}
    total_awas = 0
    total_siaga = 0

    for rec in cell_records:
        cid = rec["cell_id"]
        if cid not in meta_by_id:
            continue
        rows_by_id[cid] = {"meta": meta_by_id[cid], "rec": rec}
        if rec["level"] == "awas":
            total_awas += 1
        elif rec["level"] == "siaga":
            total_siaga += 1
        if rec["level"] in ("siaga", "awas") and rec.get("drivers"):
            dname = rec["drivers"][0]["name"]
            driver_freq[dname] = driver_freq.get(dname, 0) + 1

    def agg_cells(recs: list[dict[str, Any]], scale: str) -> dict[str, Any]:
        sp = [0.0] * 5
        n_siaga = 0
        n_awas = 0
        n_waspada = 0
        for item in recs:
            hist = item["history"]
            for i in range(5):
                sp[i] += hist[i] if i < len(hist) else item["p"]
            lvl = item["level"]
            if lvl == "awas":
                n_awas += 1
            elif lvl == "siaga":
                n_siaga += 1
            elif lvl == "waspada":
                n_waspada += 1
        rounded_sp = [round(v, 1) for v in sp]
        dyn_kind, trend, _, _ = classify_dynamics(rounded_sp, scale)
        now = sp[-1]
        prev = sp[-2] if len(sp) >= 2 else now
        return {
            "sparkline": rounded_sp,
            "expected_cells": round(now, 1),
            "n_siaga": n_siaga,
            "n_awas": n_awas,
            "n_waspada": n_waspada,
            "trend": trend,
            "dyn_kind": dyn_kind,
            "now": now,
            "prev": prev,
        }

    regions_out: list[dict[str, Any]] = []
    prov_levels: list[str] = []
    total_now = 0.0
    total_prev = 0.0
    regional_sp = [0.0] * 5

    for pid in ("61", "62", "63", "64", "65"):
        p_recs = [v["rec"] for v in rows_by_id.values() if v["meta"]["province_id"] == pid]
        pname = next((v["meta"]["province"] for v in rows_by_id.values() if v["meta"]["province_id"] == pid), pid)
        pa = agg_cells(p_recs, "province")
        plvl = classify_prov_level(pa["n_awas"], pa["n_siaga"], pa["n_waspada"], pa["expected_cells"], len(p_recs))
        prov_levels.append(plvl)
        total_now += pa["now"]
        total_prev += pa["prev"]
        for i in range(5):
            regional_sp[i] += pa["sparkline"][i]

        kids_out = []
        for kid, kname, _, _ in KABS[pid]:
            krecs = [v["rec"] for v in rows_by_id.values() if v["meta"]["kabupaten_id"] == kid]
            if not krecs:
                continue
            ka = agg_cells(krecs, "kabupaten")
            klvl = classify_kab_level(ka["n_awas"], ka["n_siaga"], ka["n_waspada"], ka["expected_cells"])
            kids_out.append(
                {
                    "region_id": kid,
                    "name": kname,
                    "level": klvl,
                    "expected_cells": ka["expected_cells"],
                    "n_siaga": ka["n_siaga"],
                    "n_awas": ka["n_awas"],
                    "trend": ka["trend"],
                    "sparkline": ka["sparkline"],
                }
            )
        kids_out.sort(key=lambda x: x["expected_cells"], reverse=True)
        regions_out.append(
            {
                "region_id": pid,
                "name": pname,
                "level": plvl,
                "expected_cells": pa["expected_cells"],
                "n_siaga": pa["n_siaga"],
                "n_awas": pa["n_awas"],
                "trend": pa["trend"],
                "sparkline": pa["sparkline"],
                "children": kids_out,
            }
        )

    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "regions.json").write_text(json.dumps(regions_out, indent=2), "utf-8")

    total_kritis = total_awas + total_siaga
    headline = classify_regional_level(prov_levels, total_awas, total_kritis, total_now)
    reg_kind, _, reg_delta, reg_rel = classify_dynamics(regional_sp, "regional")

    vcov = float(period_meta["viirs_cov"])
    confidence = "tidak_lengkap" if vcov < 0.8 else ("rendah" if n_fire_in < 30 else "tinggi")

    by_level: dict[str, list[str]] = {}
    text_line: dict[str, str] = {}
    for lvl, cap in (("awas", 4), ("siaga", 4), ("waspada", 3)):
        items = []
        for prov in regions_out:
            names = [k["name"] for k in prov["children"] if k["level"] == lvl][:cap]
            if names:
                items.append((PROVINCE_SHORT[prov["region_id"]], names))
        if items:
            by_level[lvl] = [f"{sh}: {', '.join(ns)}" for sh, ns in items]
            text_line[lvl] = ", ".join(
                f"{sh} ({', '.join(n if i == 0 else n.replace('Kab. ', '') for i, n in enumerate(ns))})"
                for sh, ns in items
            )
        else:
            text_line[lvl] = "-"

    dyn_label_map = {
        "melonjak": f"ESKALASI CEPAT (+{reg_rel}%)",
        "meningkat": f"meningkat (+{round(reg_delta)} sel)",
        "stabil": "stabil",
        "menurun": f"menurun ({round(reg_delta)} sel)",
        "mereda": f"mereda signifikan ({reg_rel}%)",
    }
    if headline == "awas":
        action_line = "Siaga penuh patroli darat & fokus pemadaman dini di zona inti 1 km."
    elif headline == "siaga":
        action_line = (
            "Intensifkan patroli gambut & cegah rambatan ke sel tetangga."
            if reg_kind in ("melonjak", "meningkat")
            else "Siagakan regu patroli di wilayah kritis & pantau perkembangan harian."
        )
    elif headline == "waspada":
        action_line = (
            "Waspadai tren kenaikan; verifikasi hotspot lokal & siagakan posko."
            if reg_kind in ("melonjak", "meningkat")
            else "Pantau titik lokal & lakukan verifikasi hotspot harian."
        )
    else:
        action_line = "Pemantauan rutin; kondisi daratan Kalimantan relatif aman."

    conf_text = (
        "TINGGI (musim api aktif; cakupan satelit penuh)."
        if confidence == "tinggi"
        else "RENDAH (periode sepi api; potensi ignisi baru lebih sulit diprediksi)."
        if confidence == "rendah"
        else f"DATA TIDAK LENGKAP (cakupan VIIRS {round(vcov * 100)}%; interpretasikan dengan hati-hati)."
    )
    top_drv_names = [k.lower() for k, _ in sorted(driver_freq.items(), key=lambda x: -x[1])[:3]]
    drv_summary = (
        ", ".join(top_drv_names)
        if top_drv_names
        else "aktivitas api VIIRS, anomali kekeringan, kondisi lahan gambut"
    )

    bulletin_text = "\n".join(
        [
            f"PERINGATAN DINI POTENSI HOTSPOT [{headline.upper()} REGIONAL]",
            f"Berlaku: {fmt_range_id(period_meta['target_start'], period_meta['target_end'])} | Diterbitkan: {fmt_date_id(period_meta['issued_at'])}",
            "",
            f"AWAS   : {text_line['awas']}",
            f"SIAGA  : {text_line['siaga']}",
            f"WASPADA: {text_line['waspada']}",
            "",
            f"Perkiraan sel terdampak (32 km): {round(total_now)} (periode lalu {round(total_prev)}, {dyn_label_map[reg_kind]}).",
            f"Rekomendasi aksi: {action_line}",
            f"Faktor dominan (TreeSHAP): {drv_summary}.",
            f"Keyakinan: {conf_text}",
        ]
    )
    bulletin_json = {
        "headline_level": headline,
        "title": "Peringatan Dini Potensi Hotspot",
        "valid_from": period_meta["target_start"],
        "valid_to": period_meta["target_end"],
        "issued_at": period_meta["issued_at"],
        "confidence": confidence,
        "text": bulletin_text,
        "by_level": by_level,
    }
    (out_dir / "bulletin.json").write_text(json.dumps(bulletin_json, indent=2), "utf-8")
    return regions_out, bulletin_json, total_now


def export_period_bundle(
    bundle: Any,
    grid_cells: list[dict[str, Any]],
    period_meta: dict[str, Any],
    zone_p: np.ndarray,
    cnn_raw: np.ndarray,
    drivers_list: list[list[dict[str, Any]]],
    fire_in_patch: np.ndarray,
    hist_p: dict[tuple[int, int], list[float]],
    hist_obs: dict[tuple[int, int], list[int | None]],
    obs_patch: np.ndarray | None,
    ev_patch: np.ndarray | None,
    out_dir: Path,
) -> dict[str, Any]:
    """Write cells.json, regions.json, bulletin.json, core_1km.png, and verification.json."""
    out_dir.mkdir(parents=True, exist_ok=True)

    a_lon, _, west, _, e_lat, north = [float(x) for x in bundle.geo["transform"]]
    east = west + bundle.W * a_lon
    south = north + bundle.H * e_lat
    core_bounds = [
        [round(west, 5), round(north, 5)],
        [round(east, 5), round(north, 5)],
        [round(east, 5), round(south, 5)],
        [round(west, 5), round(south, 5)],
    ]

    nb_fire = ndimage.maximum_filter(fire_in_patch.astype(np.uint8), size=3, mode="constant") > 0
    n_fire_in = int(fire_in_patch.sum())
    regime = "sepi" if n_fire_in < 15 else ("transisi" if n_fire_in < 30 else "aktif")

    cell_records: list[dict[str, Any]] = []
    for meta in grid_cells:
        r, c = meta["row"], meta["col"]
        idx = r * bundle.PW + c
        p_val = round(float(np.clip(zone_p[r, c], 0.0, 1.0)), 3)
        lvl = bundle.level_of(float(zone_p[r, c]))
        if fire_in_patch[r, c]:
            cat = "lanjutan"
        elif nb_fire[r, c]:
            cat = "rambatan"
        else:
            cat = "baru"

        h = hist_p[(r, c)]
        p_prev = round(float(h[-2]), 3) if len(h) >= 2 else p_val
        oh = hist_obs[(r, c)]
        drv = drivers_list[idx] if idx < len(drivers_list) else []

        cell_records.append(
            {
                "cell_id": meta["cell_id"],
                "p": p_val,
                "level": lvl,
                "category": cat,
                "drivers": drv,
                "p_prev": p_prev,
                "history": [round(float(v), 3) for v in h],
                "observed_history": oh,
            }
        )

    cells_json = {
        "target_start": period_meta["target_start"],
        "threshold": round(bundle.threshold_rawan, 3),
        "regime": regime,
        "n_fire_cells_input": n_fire_in,
        "viirs_coverage": round(float(period_meta["viirs_cov"]), 2),
        "core_bounds": core_bounds,
        "cells": cell_records,
    }
    (out_dir / "cells.json").write_text(
        json.dumps(cells_json, separators=(",", ":")), "utf-8"
    )

    _, bulletin_json, total_now = build_regions_and_bulletin(
        grid_cells=grid_cells,
        cell_records=cell_records,
        period_meta=period_meta,
        n_fire_in=n_fire_in,
        out_dir=out_dir,
    )
    headline = bulletin_json["headline_level"]

    # Core 1km PNG
    n_core = render_core_1km_png(bundle, zone_p, cnn_raw, out_dir / "core_1km.png")

    # Verification JSON (only if verified & MODIS ground truth available)
    verif_summary = None
    if period_meta["status"] == "verified" and obs_patch is not None:
        tp = fp = fn = tn = 0
        ptp = pfp = pfn = 0
        by_lvl_obs: dict[str, list[int]] = {"rendah": [], "waspada": [], "siaga": [], "awas": []}
        vcells = []
        for meta in grid_cells:
            r, c = meta["row"], meta["col"]
            # Check ev_patch if provided
            obs = int(bool(obs_patch[r, c]))
            pred = int(zone_p[r, c] >= bundle.threshold_rawan)
            if pred and obs:
                outcome = "TP"
                tp += 1
            elif pred and not obs:
                outcome = "FP"
                fp += 1
            elif not pred and obs:
                outcome = "FN"
                fn += 1
            else:
                outcome = "TN"
                tn += 1

            pp = int(bool(fire_in_patch[r, c]))
            if pp and obs:
                ptp += 1
            elif pp and not obs:
                pfp += 1
            elif not pp and obs:
                pfn += 1

            lvl = bundle.level_of(float(zone_p[r, c]))
            by_lvl_obs[lvl].append(obs)
            vcells.append({"cell_id": meta["cell_id"], "observed": obs, "outcome": outcome})

        prec = tp / max(tp + fp, 1)
        rec = tp / max(tp + fn, 1)
        f1 = (2 * tp) / max(2 * tp + fp + fn, 1)
        pf1 = (2 * ptp) / max(2 * ptp + pfp + pfn, 1)
        hit = {
            lvl: round(float(sum(vals) / len(vals)), 2) if vals else 0.0
            for lvl, vals in by_lvl_obs.items()
        }
        verif_json = {
            "f1": round(f1, 2),
            "precision": round(prec, 2),
            "recall": round(rec, 2),
            "persist_f1": round(pf1, 2),
            "per_level_hit_rate": hit,
            "cells": vcells,
        }
        (out_dir / "verification.json").write_text(
            json.dumps(verif_json, separators=(",", ":")), "utf-8"
        )
        verif_summary = {"f1": verif_json["f1"], "precision": verif_json["precision"], "recall": verif_json["recall"]}

    return {
        "target_start": period_meta["target_start"],
        "headline": headline,
        "expected_cells": round(total_now, 1),
        "n_core_px": n_core,
        "verif": verif_summary,
    }
