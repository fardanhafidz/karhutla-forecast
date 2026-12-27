"""Live Google Earth Engine data ingestion & Canadian FWI update for 16-day forecasts."""

from __future__ import annotations

import io
import json
import math
import os
import zipfile
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import numpy as np
import requests
from scipy import ndimage


def init_gee() -> Any:
    """Initialize Earth Engine from GEE_SERVICE_ACCOUNT_JSON or GEE_SERVICE_ACCOUNT_FILE."""
    import ee
    from google.oauth2 import service_account

    scopes = ["https://www.googleapis.com/auth/earthengine"]
    sa_json = os.environ.get("GEE_SERVICE_ACCOUNT_JSON")
    project = os.environ.get("GEE_PROJECT", "karhutla-forecast")

    if sa_json:
        info = json.loads(sa_json)
        creds = service_account.Credentials.from_service_account_info(info, scopes=scopes)
        project = info.get("project_id", project)
    else:
        sa_file = os.environ.get("GEE_SERVICE_ACCOUNT_FILE", "secrets/gee-service-account.json")
        creds = service_account.Credentials.from_service_account_file(sa_file, scopes=scopes)

    ee.Initialize(credentials=creds, project=project)
    return ee


def _download_ee_image(ee_img: Any, region_coords: list[list[float]], transform: list[float], w: int, h: int, band_names: list[str]) -> dict[str, np.ndarray]:
    """Download an Earth Engine image as GeoTIFF bytes on exact [W, H] grid."""
    import rasterio
    from rasterio.io import MemoryFile

    url = ee_img.select(band_names).getDownloadURL(
        {
            "format": "GEO_TIFF",
            "crs": "EPSG:4326",
            "crs_transform": transform,
            "dimensions": [w, h],
        }
    )
    resp = requests.get(url, timeout=180)
    resp.raise_for_status()
    content = resp.content

    if content[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(content)) as zf:
            tif_name = [n for n in zf.namelist() if n.endswith(".tif")][0]
            content = zf.read(tif_name)

    with MemoryFile(content) as mem:
        with mem.open() as src:
            arr = src.read().astype(np.float32)
    return {name: arr[i] for i, name in enumerate(band_names)}


def _fill_coarse_array(arr: np.ndarray, default_val: float, lo: float, hi: float) -> np.ndarray:
    """Replace non-finite coarse grid entries via nearest-valid fill, then clip to [lo, hi]."""
    out = np.asarray(arr, dtype=np.float32).copy()
    finite = np.isfinite(out)
    if not finite.all():
        if finite.any():
            _, (iy, ix) = ndimage.distance_transform_edt(~finite, return_indices=True)
            out = out[iy, ix]
        else:
            out = np.full(out.shape, default_val, dtype=np.float32)
    return np.clip(out, lo, hi).astype(np.float32)


def check_latest_gee_availability(ee: Any) -> dict[str, str]:
    """Query latest available image dates across required Earth Engine collections."""
    cols = {
        "viirs": "NASA/VIIRS/002/VNP14A1",
        "firms": "FIRMS",
        "mod14": "MODIS/061/MOD14A1",
        "myd14": "MODIS/061/MYD14A1",
        "mod13": "MODIS/061/MOD13A2",
        "myd13": "MODIS/061/MYD13A2",
        "mod11": "MODIS/061/MOD11A2",
        "myd11": "MODIS/061/MYD11A2",
        "mod16": "MODIS/061/MOD16A2",
        "chirps": "UCSB-CHG/CHIRPS/DAILY",
        "era5": "ECMWF/ERA5_LAND/DAILY_AGGR",
    }
    latest: dict[str, str] = {}
    for k, cid in cols.items():
        try:
            col = ee.ImageCollection(cid).filterDate("2026-01-01", "2030-01-01")
            img = col.sort("system:time_start", False).first()
            latest[k] = ee.Date(img.get("system:time_start")).format("YYYY-MM-dd").getInfo()
        except Exception:
            latest[k] = "unavailable"
    return latest


def fetch_target_fire_mask(
    ee: Any,
    target_start: str,
    target_end: str,
    geo: dict[str, Any],
    land_mask: np.ndarray,
) -> np.ndarray | None:
    """Fetch observed MODIS MOD14A1 fire mask (0/1/255) for verifying a past period."""
    d0 = target_start
    d1_excl = (date.fromisoformat(target_end) + timedelta(days=1)).isoformat()
    window_days = (date.fromisoformat(target_end) - date.fromisoformat(target_start)).days + 1
    min_days = max(1, int(round(window_days * 0.75)))
    col = ee.ImageCollection("MODIS/061/MOD14A1").filterDate(d0, d1_excl)
    if int(col.size().getInfo()) < min_days:
        return None

    def to_fire(img):
        fm = img.select("FireMask")
        return fm.gte(7).rename("fire").unmask(0)

    def to_valid(img):
        fm = img.select("FireMask")
        return fm.gte(3).rename("valid").unmask(0)

    fire_any = col.map(to_fire).max().toFloat()
    valid_any = col.map(to_valid).max().toFloat()
    a, _, west, _, e, north = [float(x) for x in geo["transform"]]
    transform = [a, 0.0, west, 0.0, e, north]
    bands = _download_ee_image(
        ee.Image.cat([fire_any, valid_any]),
        [],
        transform,
        int(geo["W"]),
        int(geo["H"]),
        ["fire", "valid"],
    )
    mask = np.where(bands["fire"] > 0.5, 1, np.where(bands["valid"] > 0.5, 0, 255)).astype(np.uint8)
    mask[~land_mask] = 255
    return mask


def update_fwi_step(
    prev_dc: np.ndarray,
    prev_dmc: np.ndarray,
    prev_ffmc: np.ndarray,
    temp_c: np.ndarray,
    rh_pct: np.ndarray,
    wind_kmh: np.ndarray,
    rain_mm: np.ndarray,
    month: int,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """
    One daily step of Canadian FWI System (Van Wagner 1987) with equatorial day-length factors.
    Returns (ffmc, dmc, dc, bui, fwi).
    """
    # FFMC
    mo = 147.2 * (101.0 - prev_ffmc) / (59.5 + prev_ffmc)
    rf = np.maximum(rain_mm - 0.5, 0.0)
    has_r = rain_mm > 0.5
    mr_low = mo + 42.5 * rf * np.exp(-100.0 / (251.0 - mo)) * (1.0 - np.exp(-6.93 / np.maximum(rf, 1e-6)))
    mr_hi = mr_low + 0.0015 * ((mo - 150.0) ** 2) * np.sqrt(np.maximum(rf, 0.0))
    mo = np.where(has_r, np.clip(np.where(mo > 150.0, mr_hi, mr_low), 0.0, 250.0), mo)

    ed = (
        0.942 * (rh_pct ** 0.679)
        + 11.0 * np.exp((rh_pct - 100.0) / 10.0)
        + 0.18 * (21.1 - temp_c) * (1.0 - np.exp(-0.115 * rh_pct))
    )
    ew = (
        0.618 * (rh_pct ** 0.753)
        + 10.0 * np.exp((rh_pct - 100.0) / 10.0)
        + 0.18 * (21.1 - temp_c) * (1.0 - np.exp(-0.115 * rh_pct))
    )
    ko = 0.424 * (1.0 - (rh_pct / 100.0) ** 1.7) + 0.0694 * np.sqrt(np.maximum(wind_kmh, 0.0)) * (
        1.0 - (rh_pct / 100.0) ** 8
    )
    kd = ko * 0.581 * np.exp(0.0365 * temp_c)
    kl = 0.424 * (1.0 - ((100.0 - rh_pct) / 100.0) ** 1.7) + 0.0694 * np.sqrt(np.maximum(wind_kmh, 0.0)) * (
        1.0 - ((100.0 - rh_pct) / 100.0) ** 8
    )
    kw = kl * 0.581 * np.exp(0.0365 * temp_c)
    m = np.where(mo > ed, ed + (mo - ed) * (10.0 ** (-kd)), np.where(mo < ew, ew - (ew - mo) * (10.0 ** (-kw)), mo))
    ffmc = np.clip(59.5 * (250.0 - m) / (147.2 + m), 0.0, 101.0)

    # DMC (equatorial Le ≈ 9.0)
    le = 9.0
    dmc_safe = np.maximum(prev_dmc, 1e-6)
    re = 0.92 * rain_mm - 1.27
    mo_dmc = 20.0 + np.exp(5.6348 - prev_dmc / 43.43)
    b = np.where(
        prev_dmc <= 33.0,
        100.0 / (0.5 + 0.3 * dmc_safe),
        np.where(prev_dmc <= 65.0, 14.0 - 1.3 * np.log(dmc_safe), 6.2 * np.log(dmc_safe) - 17.2),
    )
    mr_dmc = mo_dmc + 1000.0 * re / np.maximum(48.77 + b * re, 1e-6)
    pr_dmc = np.where(rain_mm > 1.5, np.maximum(244.72 - 43.43 * np.log(np.maximum(mr_dmc - 20.0, 1e-6)), 0.0), prev_dmc)
    k_dmc = 1.894 * np.maximum(temp_c + 1.1, 0.0) * (100.0 - rh_pct) * le * 1e-6
    dmc = np.clip(pr_dmc + 100.0 * k_dmc, 0.0, 500.0)

    # DC (equatorial Lf = 1.39 year-round, Lawson & Armitage 2008)
    lf = 1.39
    rd = 0.83 * rain_mm - 1.27
    qo = 800.0 * np.exp(-prev_dc / 400.0)
    qr = qo + 3.937 * rd
    dr = np.where(rain_mm > 2.8, np.maximum(400.0 * np.log(800.0 / np.maximum(qr, 1e-6)), 0.0), prev_dc)
    v_dc = 0.36 * np.maximum(temp_c + 2.8, 0.0) + lf
    dc = np.clip(np.maximum(dr + 0.5 * v_dc, 0.0), 0.0, 1200.0)

    # ISI, BUI, FWI
    f_wind = np.exp(0.05039 * wind_kmh)
    f_m = 91.9 * np.exp(-0.1386 * m) * (1.0 + (m ** 5.31) / 4.93e7)
    isi = 0.208 * f_wind * f_m
    bui = np.where(
        dmc <= 0.4 * dc,
        0.8 * dmc * dc / np.maximum(dmc + 0.4 * dc, 1e-6),
        dmc - (1.0 - 0.8 * dc / np.maximum(dmc + 0.4 * dc, 1e-6)) * (0.92 + (0.0114 * dmc) ** 1.7),
    )
    bui = np.maximum(bui, 0.0)
    f_d = np.where(bui <= 80.0, 0.626 * (bui ** 0.809) + 2.0, 1000.0 / (25.0 + 108.64 * np.exp(-0.023 * bui)))
    b_val = 0.1 * isi * f_d
    b_safe = np.maximum(b_val, 1.0001)
    fwi = np.where(b_val > 1.0, np.exp(2.72 * ((0.434 * np.log(b_safe)) ** 0.647)), np.maximum(b_val, 0.0))
    return (
        np.nan_to_num(ffmc, nan=85.0, posinf=101.0, neginf=0.0).astype(np.float32),
        np.nan_to_num(dmc, nan=6.0, posinf=500.0, neginf=0.0).astype(np.float32),
        np.nan_to_num(dc, nan=15.0, posinf=1200.0, neginf=0.0).astype(np.float32),
        np.nan_to_num(bui, nan=0.0, posinf=500.0, neginf=0.0).astype(np.float32),
        np.nan_to_num(fwi, nan=0.0, posinf=200.0, neginf=0.0).astype(np.float32),
    )


def fetch_gee_period(
    ee: Any,
    input_start: str,
    input_end: str,
    geo: dict[str, Any],
    land_mask: np.ndarray,
    prev_fwi_state: dict[str, np.ndarray] | None = None,
) -> dict[str, Any] | None:
    """
    Fetch one input window (normally 16 days, shorter at year-end) from GEE on the exact Kalimantan raster grid.
    Returns None if mandatory ERA5-Land coverage for the window isn't ready yet.
    """
    d0 = input_start
    d1_excl = (date.fromisoformat(input_end) + timedelta(days=1)).isoformat()
    window_days = (date.fromisoformat(input_end) - date.fromisoformat(input_start)).days + 1
    min_days = max(1, int(round(window_days * 0.75)))
    w, h = int(geo["W"]), int(geo["H"])
    a, _, west, _, e, north = [float(x) for x in geo["transform"]]
    transform = [a, 0.0, west, 0.0, e, north]

    # Check ERA5-Land readiness first (mandatory; CHIRPS falls back to ERA5 precipitation if lagging)
    era_col = ee.ImageCollection("ECMWF/ERA5_LAND/DAILY_AGGR").filterDate(d0, d1_excl)
    ch_col = ee.ImageCollection("UCSB-CHG/CHIRPS/DAILY").filterDate(d0, d1_excl)
    n_era5 = int(era_col.size().getInfo())
    n_ch = int(ch_col.size().getInfo())
    if n_era5 < min_days:
        return None

    use_era5_rain = n_ch < min_days
    if use_era5_rain:
        rain_source = "era5_fallback"
        rain_col = era_col.select("total_precipitation_sum").map(
            lambda img: img.multiply(1000.0).rename("precipitation").copyProperties(img, ["system:time_start"])
        )
    else:
        rain_source = "chirps"
        rain_col = ch_col.select("precipitation")

    # 1. MODIS NDVI, LST, ET, PET (with Aqua MYD13A2 / MYD11A2 fallbacks when Terra lags)
    ndvi_col = ee.ImageCollection("MODIS/061/MOD13A2").filterDate(d0, d1_excl)
    ndvi_source = "mod13"
    if int(ndvi_col.size().getInfo()) == 0:
        ndvi_col = ee.ImageCollection("MODIS/061/MYD13A2").filterDate(d0, d1_excl)
        ndvi_source = "myd13_fallback" if int(ndvi_col.size().getInfo()) > 0 else "none"
    ndvi_img = (
        ndvi_col.select("NDVI").mean().multiply(0.0001).unmask(-9999.0).toFloat()
        if ndvi_source != "none"
        else ee.Image.constant(-9999.0).toFloat()
    )

    lst_col = ee.ImageCollection("MODIS/061/MOD11A2").filterDate(d0, d1_excl)
    lst_source = "mod11"
    if int(lst_col.size().getInfo()) == 0:
        lst_col = ee.ImageCollection("MODIS/061/MYD11A2").filterDate(d0, d1_excl)
        lst_source = "myd11_fallback" if int(lst_col.size().getInfo()) > 0 else "none"
    lst_img = (
        lst_col.select("LST_Day_1km").mean().multiply(0.02).subtract(273.15).unmask(-9999.0).toFloat()
        if lst_source != "none"
        else ee.Image.constant(-9999.0).toFloat()
    )

    et_col = ee.ImageCollection("MODIS/061/MOD16A2GF").filterDate(d0, d1_excl)
    et_source = "mod16gf"
    if int(et_col.size().getInfo()) == 0:
        et_col = ee.ImageCollection("MODIS/061/MOD16A2").filterDate(d0, d1_excl)
        et_source = "mod16" if int(et_col.size().getInfo()) > 0 else "none"
    has_et = et_source != "none"
    et_img = et_col.select("ET").sum().multiply(0.1).unmask(-9999.0).toFloat() if has_et else ee.Image.constant(-9999.0).toFloat()
    pet_img = et_col.select("PET").sum().multiply(0.1).unmask(-9999.0).toFloat() if has_et else ee.Image.constant(-9999.0).toFloat()

    modis_stack = ee.Image.cat([
        ndvi_img.rename("ndvi"),
        lst_img.rename("lst"),
        et_img.rename("et"),
        pet_img.rename("pet"),
    ])
    modis_b = _download_ee_image(modis_stack, [], transform, w, h, ["ndvi", "lst", "et", "pet"])
    ndvi = np.where(modis_b["ndvi"] <= -9000.0, np.nan, np.clip(modis_b["ndvi"], -0.2, 1.0))
    lst = np.where(modis_b["lst"] <= -9000.0, np.nan, modis_b["lst"])
    lst[lst < 5.0] = np.nan
    np.minimum(lst, 60.0, out=lst)
    pet = np.where(modis_b["pet"] <= -9000.0, np.nan, modis_b["pet"])
    et = np.where(modis_b["et"] <= -9000.0, np.nan, modis_b["et"])
    et = np.where(np.isfinite(et) & np.isfinite(pet) & (et > pet), pet, et)
    raw_modis = np.stack([ndvi, lst, et, pet], axis=0).astype(np.float32)

    # 2. Rainfall & ERA5 soil moisture + met
    ch_sum = rain_col.select("precipitation").sum().unmask(0.0).rename("chirps").toFloat()
    sm_mean = era_col.select("volumetric_soil_water_layer_1").mean().unmask(-9999.0).rename("sm").toFloat()

    def _era_met(img):
        tc = img.select("temperature_2m").subtract(273.15)
        td = img.select("dewpoint_temperature_2m").subtract(273.15)
        es = tc.multiply(17.27).divide(tc.add(237.3)).exp().multiply(0.6108)
        ea = td.multiply(17.27).divide(td.add(237.3)).exp().multiply(0.6108)
        vpd = es.subtract(ea).max(0.0).rename("vpd")
        u = img.select("u_component_of_wind_10m").rename("u10")
        v = img.select("v_component_of_wind_10m").rename("v10")
        return ee.Image.cat([vpd, u, v])

    met_img = era_col.map(_era_met).mean().unmask(-9999.0).toFloat()
    env_b = _download_ee_image(
        ee.Image.cat([ch_sum, sm_mean, met_img]),
        [],
        transform,
        w,
        h,
        ["chirps", "sm", "vpd", "u10", "v10"],
    )
    for k in ("sm", "vpd", "u10", "v10"):
        env_b[k] = np.where(env_b[k] <= -9000.0, np.nan, env_b[k])

    # 3. Fire products (VIIRS, Aqua, Terra) with 0-image guards and Aqua/FIRMS fallbacks
    viirs_col = ee.ImageCollection("NASA/VIIRS/002/VNP14A1").filterDate(d0, d1_excl)
    aqua_col = ee.ImageCollection("MODIS/061/MYD14A1").filterDate(d0, d1_excl)
    terra_col = ee.ImageCollection("MODIS/061/MOD14A1").filterDate(d0, d1_excl)

    n_viirs_raw = int(viirs_col.size().getInfo())
    n_aqua = int(aqua_col.size().getInfo())
    n_terra_raw = int(terra_col.size().getInfo())

    n_firms = 0
    firms_col = None
    if n_terra_raw < min_days or n_viirs_raw < min_days:
        firms_col = ee.ImageCollection("FIRMS").filterDate(d0, d1_excl)
        n_firms = int(firms_col.size().getInfo())

    end_ms = ee.Date(input_end).millis()
    fire_imgs = []
    fire_bands: list[str] = []

    if n_viirs_raw > 0:
        def _v_prep(img):
            fm = img.select("FireMask")
            fire = fm.gte(7).unmask(0).toFloat().rename("fire")
            frp = img.select("MaxFRP").multiply(fire).unmask(0).toFloat().rename("frp")
            days_ago = end_ms.subtract(img.date().millis()).divide(86400000.0)
            ds = ee.Image.constant(99.0).where(fire.gt(0.5), days_ago).toFloat().rename("ds")
            return ee.Image.cat([fire, frp, ds])

        v_mapped = viirs_col.map(_v_prep)
        fire_imgs.extend([
            v_mapped.select("fire").sum().rename("v_days").toFloat(),
            v_mapped.select("frp").max().rename("v_frp").toFloat(),
            v_mapped.select("ds").min().rename("v_ds").toFloat(),
        ])
        fire_bands.extend(["v_days", "v_frp", "v_ds"])

    if n_aqua > 0:
        def _a_prep(img):
            fm = img.select("FireMask")
            fire = fm.gte(7).unmask(0).toFloat().rename("fire")
            valid = fm.gte(3).unmask(0).toFloat().rename("valid")
            days_ago = end_ms.subtract(img.date().millis()).divide(86400000.0)
            ds = ee.Image.constant(99.0).where(fire.gt(0.5), days_ago).toFloat().rename("ds")
            return ee.Image.cat([fire, valid, ds])

        a_mapped = aqua_col.map(_a_prep)
        fire_imgs.extend([
            a_mapped.select("fire").sum().rename("a_days").toFloat(),
            a_mapped.select("valid").sum().rename("a_obs").toFloat(),
            a_mapped.select("ds").min().rename("a_ds").toFloat(),
        ])
        fire_bands.extend(["a_days", "a_obs", "a_ds"])

    if n_terra_raw > 0:
        fire_imgs.extend([
            terra_col.map(lambda i: i.select("FireMask").gte(7).unmask(0).toFloat()).sum().rename("t_days").toFloat(),
            terra_col.map(lambda i: i.select("FireMask").gte(3).unmask(0).toFloat()).sum().rename("t_obs").toFloat(),
        ])
        fire_bands.extend(["t_days", "t_obs"])

    need_firms_dl = firms_col is not None and n_firms > 0 and n_aqua < min_days
    if need_firms_dl:
        def _f_prep(img):
            conf = img.select("confidence")
            f50 = conf.gte(50).unmask(0).toFloat().rename("f50")
            f80 = conf.gte(80).unmask(0).toFloat().rename("f80")
            days_ago = end_ms.subtract(img.date().millis()).divide(86400000.0)
            ds50 = ee.Image.constant(99.0).where(f50.gt(0.5), days_ago).toFloat().rename("ds50")
            return ee.Image.cat([f50, f80, ds50])

        f_mapped = firms_col.map(_f_prep)
        fire_imgs.extend([
            f_mapped.select("f50").sum().rename("f50_days").toFloat(),
            f_mapped.select("ds50").min().rename("f50_ds").toFloat(),
            f_mapped.select("f80").sum().rename("f80_days").toFloat(),
        ])
        fire_bands.extend(["f50_days", "f50_ds", "f80_days"])

    fire_b: dict[str, np.ndarray] = (
        _download_ee_image(ee.Image.cat(fire_imgs), [], transform, w, h, fire_bands)
        if fire_imgs
        else {}
    )
    v_days_arr = np.nan_to_num(fire_b.get("v_days", np.zeros((h, w), dtype=np.float32)), nan=0.0).clip(0.0, 32.0)
    v_frp_arr = np.nan_to_num(fire_b.get("v_frp", np.zeros((h, w), dtype=np.float32)), nan=0.0).clip(0.0, None)
    v_ds_arr = np.nan_to_num(fire_b.get("v_ds", np.full((h, w), 99.0, dtype=np.float32)), nan=99.0).clip(0.0, 99.0)
    a_days_arr = np.nan_to_num(fire_b.get("a_days", np.zeros((h, w), dtype=np.float32)), nan=0.0).clip(0.0, 32.0)
    a_obs_arr = np.nan_to_num(fire_b.get("a_obs", np.zeros((h, w), dtype=np.float32)), nan=0.0).clip(0.0, 32.0)
    a_ds_arr = np.nan_to_num(fire_b.get("a_ds", np.full((h, w), 99.0, dtype=np.float32)), nan=99.0).clip(0.0, 99.0)
    t_days_arr = np.nan_to_num(fire_b.get("t_days", np.zeros((h, w), dtype=np.float32)), nan=0.0).clip(0.0, 32.0)
    t_obs_arr = np.nan_to_num(fire_b.get("t_obs", np.zeros((h, w), dtype=np.float32)), nan=0.0).clip(0.0, 32.0)
    f50_days_arr = np.nan_to_num(fire_b.get("f50_days", np.zeros((h, w), dtype=np.float32)), nan=0.0).clip(0.0, 32.0)
    f50_ds_arr = np.nan_to_num(fire_b.get("f50_ds", np.full((h, w), 99.0, dtype=np.float32)), nan=99.0).clip(0.0, 99.0)
    f80_days_arr = np.nan_to_num(fire_b.get("f80_days", np.zeros((h, w), dtype=np.float32)), nan=0.0).clip(0.0, 32.0)

    # Resolve Terra fire fallback (MOD14A1 -> MYD14A1 -> FIRMS conf>=80)
    if n_terra_raw >= min_days:
        n_terra_eff = n_terra_raw
        lag_valid_val = 1.0
        terra_source = "mod14"
    elif n_aqua >= min_days:
        t_days_arr = a_days_arr.copy()
        t_obs_arr = a_obs_arr.copy()
        n_terra_eff = n_aqua
        lag_valid_val = 1.0
        terra_source = "myd14_fallback"
    elif n_firms >= min_days and need_firms_dl:
        t_days_arr = f80_days_arr.copy()
        t_obs_arr = np.full((h, w), float(n_firms), dtype=np.float32)
        n_terra_eff = n_firms
        lag_valid_val = 1.0
        terra_source = "firms_fallback"
    else:
        n_terra_eff = n_terra_raw
        lag_valid_val = 0.0
        terra_source = "none"

    # Resolve VIIRS fire fallback (VNP14A1 -> MYD14A1 -> FIRMS conf>=50); keep v_frp_arr=0 for proxies to match HF training distribution
    if n_viirs_raw >= min_days:
        n_viirs_eff = n_viirs_raw
        viirs_source = "vnp14a1"
    elif n_aqua >= min_days:
        v_days_arr = a_days_arr.copy()
        v_ds_arr = a_ds_arr.copy()
        v_frp_arr = np.zeros((h, w), dtype=np.float32)
        n_viirs_eff = n_aqua
        viirs_source = "myd14_fallback"
    elif n_firms >= min_days and need_firms_dl:
        v_days_arr = f50_days_arr.copy()
        v_ds_arr = f50_ds_arr.copy()
        v_frp_arr = np.zeros((h, w), dtype=np.float32)
        n_viirs_eff = n_firms
        viirs_source = "firms_fallback"
    else:
        n_viirs_eff = n_viirs_raw
        viirs_source = "none"

    sources = {
        "rain": rain_source,
        "ndvi": ndvi_source,
        "lst": lst_source,
        "et": et_source,
        "terra": terra_source,
        "viirs": viirs_source,
        "aqua": "myd14" if n_aqua > 0 else "none",
    }
    print(
        f"[gee] Sources {d0}..{input_end} ({window_days}d): "
        f"rain={rain_source} ndvi={ndvi_source} lst={lst_source} et={et_source} "
        f"terra={terra_source}({n_terra_eff}) viirs={viirs_source}({n_viirs_eff}; raw_vnp={n_viirs_raw}) "
        f"aqua={n_aqua} era5={n_era5} lag_valid={lag_valid_val}"
    )

    # 4. Compute simplified coarse ERA5-Land daily update for FWI if prev_fwi_state provided
    kf = 11
    hc, wc = -(-h // kf), -(-w // kf)
    coarse_transform = [a * kf, 0.0, west, 0.0, e * kf, north]
    era_mean_coarse = _download_ee_image(
        ee.Image.cat([
            era_col.select("temperature_2m_max").mean().subtract(273.15).unmask(30.0).rename("tmax"),
            era_col.select("temperature_2m").mean().subtract(273.15).unmask(27.0).rename("tmean"),
            era_col.select("dewpoint_temperature_2m").mean().subtract(273.15).unmask(23.0).rename("tdmean"),
            era_col.select("u_component_of_wind_10m").mean().unmask(0.0).rename("u10"),
            era_col.select("v_component_of_wind_10m").mean().unmask(0.0).rename("v10"),
            rain_col.select("precipitation").mean().unmask(0.0).rename("rain_day"),
            rain_col.select("precipitation").sum().unmask(0.0).rename("rain16"),
        ]).toFloat(),
        [],
        coarse_transform,
        wc,
        hc,
        ["tmax", "tmean", "tdmean", "u10", "v10", "rain_day", "rain16"],
    )
    rh = np.clip(
        100.0
        * np.exp(17.27 * era_mean_coarse["tdmean"] / (era_mean_coarse["tdmean"] + 237.3))
        / np.maximum(np.exp(17.27 * era_mean_coarse["tmean"] / (era_mean_coarse["tmean"] + 237.3)), 1e-6),
        10.0,
        100.0,
    )
    w_kmh = np.hypot(era_mean_coarse["u10"], era_mean_coarse["v10"]) * 3.6
    st_fwi = prev_fwi_state or {}
    dc = _fill_coarse_array(st_fwi.get("dc", np.full((hc, wc), 15.0, dtype=np.float32)), 15.0, 0.0, 1200.0)
    dmc = _fill_coarse_array(st_fwi.get("dmc", np.full((hc, wc), 6.0, dtype=np.float32)), 6.0, 0.0, 500.0)
    ffmc = _fill_coarse_array(st_fwi.get("ffmc", np.full((hc, wc), 85.0, dtype=np.float32)), 85.0, 0.0, 101.0)
    fwi_vals = []
    mon_num = date.fromisoformat(input_end).month
    for _ in range(window_days):
        ffmc, dmc, dc, bui, fwi = update_fwi_step(
            dc, dmc, ffmc, era_mean_coarse["tmax"], rh, w_kmh, era_mean_coarse["rain_day"], mon_num
        )
        fwi_vals.append(fwi)

    rain16 = np.nan_to_num(era_mean_coarse["rain16"], nan=0.0)
    prev_rain16 = np.nan_to_num(st_fwi.get("prev_rain16", rain16), nan=0.0)
    prev2_rain16 = np.nan_to_num(st_fwi.get("prev2_rain16", rain16), nan=0.0)
    prev_cdd = _fill_coarse_array(st_fwi.get("cdd", np.zeros((hc, wc), dtype=np.float32)), 0.0, 0.0, 365.0)
    cdd = np.clip(np.where(era_mean_coarse["rain_day"] < 1.0, prev_cdd + 8.0, 0.0), 0.0, 365.0).astype(np.float32)

    coarse_fwi = {
        "dc_end": dc.astype(np.float32),
        "dmc_end": dmc.astype(np.float32),
        "bui_end": bui.astype(np.float32),
        "fwi_mean": np.mean(fwi_vals, axis=0).astype(np.float32),
        "fwi_max": np.max(fwi_vals, axis=0).astype(np.float32),
        "cdd_end": cdd,
        "rain30": (rain16 + prev_rain16).astype(np.float32),
        "rain60": (rain16 + prev_rain16 + prev2_rain16 + rain16 * 0.75).astype(np.float32),
    }
    next_state = {
        "dc": dc,
        "dmc": dmc,
        "ffmc": ffmc,
        "cdd": cdd,
        "prev_rain16": rain16,
        "prev2_rain16": prev_rain16,
    }

    return {
        "raw_modis": raw_modis,
        "chirps": np.nan_to_num(env_b["chirps"], nan=0.0),
        "soil_moisture": env_b["sm"],
        "input_fire": (t_days_arr > 0) & land_mask,
        "terra_fire_days": t_days_arr,
        "viirs_fire_days": v_days_arr,
        "viirs_days_since": v_ds_arr,
        "viirs_frp_max": v_frp_arr,
        "aqua_fire_days": a_days_arr,
        "aqua_obs_days": a_obs_arr,
        "terra_obs_days": t_obs_arr,
        "met_raw": {"vpd": env_b["vpd"], "u10": env_b["u10"], "v10": env_b["v10"]},
        "coarse_fwi": coarse_fwi,
        "next_fwi_state": next_state,
        "n_viirs": n_viirs_eff,
        "n_viirs_raw": n_viirs_raw,
        "n_aqua": n_aqua,
        "n_terra": n_terra_eff,
        "n_terra_raw": n_terra_raw,
        "lag_valid_val": lag_valid_val,
        "sources": sources,
        "n_era5": n_era5,
        "n_ch": n_ch,
    }
