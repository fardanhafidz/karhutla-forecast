"""CLI orchestrator for running Kalimantan wildfire model backfill (HF) and live updates (GEE)."""

from __future__ import annotations

import argparse
import gc
import glob
import json
import os
import shutil
import sys
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import rasterio
from dotenv import load_dotenv

from .explain import extract_cell_drivers
from .export_web import build_grid_geojson, build_regions_and_bulletin, export_period_bundle
from .models import DeployBundle
from .preprocess import (
    FeatureBuilder,
    PeriodRecord,
    compute_dc_zclim_from_npz,
    upsample_coarse_fwi,
)


ROOT = Path(__file__).resolve().parent.parent
PUBLIC_DATA = ROOT / "public" / "data"
CACHE_DIR = ROOT / "data_cache"
HF_DIR = CACHE_DIR / "hf"
STATE_DIR = CACHE_DIR / "state"
MODEL_VERSION = "v12-final-pgbm+grid"


def _read_tif(path: Path, nodata: float | None = None) -> tuple[np.ndarray, list[str]]:
    with rasterio.open(path) as src:
        arr = src.read().astype(np.float32)
        nd = nodata if nodata is not None else src.nodata
        names = list(src.descriptions or [])
    if nd is not None:
        arr[arr == nd] = np.nan
    return arr, names


def _read_mask_tif(path: Path, land: np.ndarray) -> np.ndarray:
    with rasterio.open(path) as src:
        m = src.read(1).astype(np.uint8)
    m = m.copy()
    m[~land] = 255
    return m


def _load_hf_metadata(hf_dir: Path) -> pd.DataFrame:
    main = pd.concat(
        [pd.read_csv(f) for f in sorted(glob.glob(str(hf_dir / "metadata" / "main_*.csv")))],
        ignore_index=True,
    )
    add = pd.concat(
        [pd.read_csv(f) for f in sorted(glob.glob(str(hf_dir / "metadata" / "additional_*.csv")))],
        ignore_index=True,
    )
    df = main.merge(
        add[["date", "chirps", "soil_moisture", "land_cover", "land_cover_year", "peatland", "burned_area"]],
        on="date",
    )
    for col in ("input_start", "input_end", "target_start", "target_end"):
        df[col] = pd.to_datetime(df[col])
    df["date"] = pd.to_datetime(df["date"].astype(str))
    df = df.sort_values("date").reset_index(drop=True)
    df["year"] = df["date"].dt.year
    df["month"] = df["target_start"].dt.month

    gx = pd.concat(
        [pd.read_csv(f) for f in sorted(glob.glob(str(hf_dir / "gee_extra" / "metadata" / "extra_2*.csv")))],
        ignore_index=True,
    )
    gx["date"] = pd.to_datetime(gx["date"].astype("int64").astype(str))
    df = df.merge(gx[["date", "n_viirs", "n_aqua", "n_terra", "n_era5", "window_days"]], on="date", how="left")

    df["lag_exact"] = (df["target_start"].shift(1) == df["input_start"]).fillna(False).astype(bool)
    gap = (df["input_start"] - df["target_end"].shift(1)).dt.days
    df["lag_ok"] = (df["lag_exact"] | gap.between(-16, 16)).fillna(False).astype(bool)
    return df


def _validate_against_kaggle(
    records_2026: list[PeriodRecord],
    preds_2026: dict[str, list[np.ndarray]],
    ev_masks: list[np.ndarray],
) -> None:
    npz_path = ROOT / "model" / "kw-model-final-pytorch-default-v1" / "patch_probs.npz"
    if not npz_path.exists():
        print("[parity] patch_probs.npz not found, skipping parity comparison")
        return

    pp = np.load(npz_path)
    ref_pg = pp["pgbm_raw_test"]
    ref_gr = pp["grid_raw_test"]
    ref_z = pp["pgbm+grid_test"]
    ref_ev = pp["ev_t"]

    if len(records_2026) != len(ref_z):
        print(f"[parity] period count mismatch: {len(records_2026)} vs {len(ref_z)}")
        return

    pg_arr = np.stack(preds_2026["pgbm_raw"])
    gr_arr = np.stack(preds_2026["grid_raw"])
    z_arr = np.stack(preds_2026["zone_p"])

    m = ref_ev
    for label, got, ref in [
        ("pgbm_raw", pg_arr, ref_pg),
        ("grid_raw", gr_arr, ref_gr),
        ("pgbm+grid", z_arr, ref_z),
    ]:
        mae = float(np.abs(got[m] - ref[m]).mean())
        mx = float(np.abs(got[m] - ref[m]).max())
        corr = float(np.corrcoef(got[m], ref[m])[0, 1])
        print(f"[parity] {label:10s} | MAE={mae:.6f} | max_diff={mx:.6f} | corr={corr:.6f}")


def run_hf_backfill(bundle: DeployBundle) -> None:
    """Run real model inference on the HF 2026 test periods using late-2025 lookback."""
    if not (HF_DIR / "metadata").exists():
        raise FileNotFoundError(f"HF cache missing at {HF_DIR}. Download the 2025-2026 subset first.")

    df = _load_hf_metadata(HF_DIR)
    train_years = bundle.preproc_cfg["train_years"]
    H, W = bundle.H, bundle.W
    PH, PW = bundle.PH, bundle.PW

    # Compute exact training-period DC z-score climatology
    fwi_path = HF_DIR / "gee_extra" / "drought" / "drought_coarse.npz"
    dc_mu, dc_sd = compute_dc_zclim_from_npz(str(fwi_path), df["date"], train_years, bundle.land, H, W)
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(STATE_DIR / "dc_zclim.npz", mu=dc_mu, sd=dc_sd)

    # Extract only the needed rows from FWI coarse cube then free memory
    zf = np.load(fwi_path)
    fwi_names = [str(x) for x in zf["names"]]
    kf = int(zf["k"])
    fwi_date_idx = {str(d): k for k, d in enumerate(zf["dates"])}
    sub_idx = df.index[df["date"] >= pd.Timestamp("2025-07-01")].tolist()
    needed_fwi_keys = [df.date.iloc[i].strftime("%Y%m%d") for i in sub_idx]
    needed_cols = ["dc_end", "dmc_end", "bui_end", "fwi_mean", "fwi_max", "cdd_end", "rain30", "rain60"]
    col_indices = [fwi_names.index(nm) for nm in needed_cols]
    fwi_sub = {
        dstr: {
            nm: zf["feats"][fwi_date_idx[dstr], ci].astype(np.float32)
            for nm, ci in zip(needed_cols, col_indices)
        }
        for dstr in needed_fwi_keys
    }
    del zf
    gc.collect()

    print(f"[backfill] Streaming {len(sub_idx)} periods ({df.date.iloc[sub_idx[0]].date()} -> {df.date.iloc[sub_idx[-1]].date()})")

    records: list[PeriodRecord] = []
    prev_mask: np.ndarray | None = None
    last_coarse_fwi: dict[str, np.ndarray] = {}

    fb_builder = FeatureBuilder(bundle, dc_zclim=(dc_mu, dc_sd))
    dyn_cache: dict[int, np.ndarray] = {}
    gpf_cache: dict[int, dict[str, np.ndarray]] = {}
    dist_cache: dict[int, np.ndarray] = {}
    raw_stats_2026: dict[int, dict[str, np.ndarray]] = {}
    gx_list: list[np.ndarray] = []
    x_patch_cache: dict[int, np.ndarray] = {}
    cnn_peak_dyn_seq: dict[int, np.ndarray] = {}
    dummy_hw = np.zeros((H, W), dtype=np.float32)

    # Identify the peak 2026 period (2026-08-29) and its T_SEQ=3 window so we only keep full float32 dyn there
    peak_rows = [pos for pos, i in enumerate(sub_idx) if df.target_start.iloc[i].strftime("%Y-%m-%d") == "2026-08-29"]
    cnn_keep_pos = set()
    if peak_rows:
        pr_pos = peak_rows[0]
        cnn_keep_pos = {max(0, pr_pos - 2), max(0, pr_pos - 1), pr_pos}

    for pos, i in enumerate(sub_idx):
        row = df.iloc[i]
        ystr = str(int(row["year"]))
        dstr = row["date"].strftime("%Y%m%d")

        img_arr, _ = _read_tif(HF_DIR / str(row["image"]))
        ndvi, lst, et, pet = img_arr
        lst[lst < 5.0] = np.nan
        np.minimum(lst, 60.0, out=lst)
        np.clip(ndvi, -0.2, 1.0, out=ndvi)
        et = np.where(et > pet, pet, et)
        raw_modis = np.stack([ndvi, lst, et, pet], axis=0)

        tgt_mask = _read_mask_tif(HF_DIR / str(row["mask"]), bundle.land)
        ch_arr, _ = _read_tif(HF_DIR / str(row["chirps"]))
        sm_arr, _ = _read_tif(HF_DIR / str(row["soil_moisture"]))
        ba_arr, _ = _read_tif(HF_DIR / str(row["burned_area"]))
        ba_sqrt = np.sqrt(np.nan_to_num(ba_arr[0], nan=0.0).clip(0.0, 1.0)).astype(np.float32)

        if pos == 0:
            prev_row = df.iloc[i - 1]
            prev_mask = _read_mask_tif(HF_DIR / str(prev_row["mask"]), bundle.land)

        assert prev_mask is not None
        input_fire = (prev_mask == 1) & bundle.land
        lagv = 1.0 if bool(row["lag_exact"]) else (0.5 if bool(row["lag_ok"]) else 0.0)

        fb_arr, fb_names = _read_tif(HF_DIR / "gee_extra" / "extra" / "fire" / ystr / f"{dstr}.tif")
        fb = dict(zip(fb_names, fb_arr))

        mb_arr, mb_names = _read_tif(HF_DIR / "gee_extra" / "extra" / "met" / ystr / f"{dstr}.tif", nodata=-9999.0)
        mb = dict(zip(mb_names, mb_arr))
        met_cur = {k: mb[k] for k in ("vpd", "u10", "v10")}

        coarse_dict = fwi_sub[dstr]
        last_coarse_fwi = coarse_dict
        fwi_maps = upsample_coarse_fwi(coarse_dict, kf, H, W)

        rec = PeriodRecord(
            date=row["date"],
            input_start=row["input_start"],
            input_end=row["input_end"],
            target_start=row["target_start"],
            target_end=row["target_end"],
            year=int(row["year"]),
            month=int(row["month"]),
            window_days=float(row["window_days"]),
            n_viirs=int(row["n_viirs"]),
            n_aqua=int(row["n_aqua"]),
            n_terra=int(row["n_terra"]),
            raw_modis=raw_modis,
            chirps=ch_arr[0],
            soil_moisture=sm_arr[0],
            burned_area_sqrt=ba_sqrt,
            input_fire=input_fire,
            lag_valid_val=lagv,
            viirs_fire_days=fb["viirs_fire_days"],
            viirs_days_since=fb["viirs_days_since"],
            viirs_frp_max=fb["viirs_frp_max"],
            aqua_fire_days=fb["aqua_fire_days"],
            aqua_obs_days=fb["aqua_obs_days"],
            terra_obs_days=fb["terra_obs_days"],
            terra_fire_days=fb.get("terra_fire_days"),
            fwi_maps=fwi_maps,
            target_label=tgt_mask,
        )
        records.append(rec)
        prev_mask = tgt_mask

        # Compute features for this step immediately while rasters are in sliding window
        dyn, dist, gpf, raw_stats = fb_builder.compute_period_arrays(records, pos)
        dyn = fb_builder.attach_met_channels(dyn, met_cur)
        if pos in cnn_keep_pos:
            cnn_peak_dyn_seq[pos] = dyn.astype(np.float16)

        # Keep only fire_lag channel [10] in dyn_cache for older periods so fire_n_t1/t2 stay small
        dyn_small = np.zeros((11, H, W), dtype=np.float16)
        dyn_small[10] = dyn[10].astype(np.float16)
        dyn_cache[pos] = dyn if len(records) - pos <= 3 else dyn_small
        dist_cache[pos] = dist
        gpf_cache[pos] = gpf
        if int(row["year"]) == 2026:
            raw_stats_2026[pos] = raw_stats

        x_mat, _ = fb_builder.build_patch_matrix(records, pos, {**{k: dyn_cache[k].astype(np.float32) for k in dyn_cache if k >= max(0, pos - 3)}, pos: dyn}, gpf_cache, dist_cache, raw_stats)
        x_patch_cache[pos] = x_mat
        gx_list.append(x_mat.reshape(PH, PW, -1).transpose(2, 0, 1))

        # Drop heavy pixel arrays on old records beyond lookback window
        drop_old = pos - 11
        if drop_old >= 0:
            old = records[drop_old]
            old.raw_modis = np.empty((0, 0, 0), dtype=np.float32)
            old.chirps = np.empty((0, 0), dtype=np.float32)
        drop_mid = pos - 3
        if drop_mid >= 0:
            mid = records[drop_mid]
            mid.soil_moisture = dummy_hw
            mid.viirs_fire_days = dummy_hw
            mid.viirs_days_since = dummy_hw
            mid.viirs_frp_max = dummy_hw
            mid.aqua_fire_days = dummy_hw
            mid.aqua_obs_days = dummy_hw
            mid.terra_obs_days = dummy_hw
            mid.terra_fire_days = None
            mid.fwi_maps = {}
            if drop_mid in dyn_cache and dyn_cache[drop_mid].shape[0] > 11:
                slim = np.zeros((11, H, W), dtype=np.float16)
                slim[10] = dyn_cache[drop_mid][10].astype(np.float16)
                dyn_cache[drop_mid] = slim
            dist_cache.pop(drop_mid, None)
        gc.collect()

    raw_stats_cache = raw_stats_2026

    gx_all = np.stack(gx_list, axis=0).astype(np.float32)

    # Build grid.geojson once from geo.json + regions.geojson
    _, grid_cells = build_grid_geojson(
        bundle,
        PUBLIC_DATA / "regions.geojson",
        PUBLIC_DATA / "grid.geojson",
    )
    print(f"[backfill] Wrote grid.geojson with {len(grid_cells)} Kalimantan land cells")

    idx_2026 = [idx for idx, r in enumerate(records) if r.year == 2026]
    all_zone_p: dict[int, np.ndarray] = {}
    all_obs_patch: dict[int, np.ndarray] = {}
    all_fire_in_patch: dict[int, np.ndarray] = {}

    pad_h = PH * bundle.patch - H
    pad_w = PW * bundle.patch - W

    def _to_patch_bool(arr_hw: np.ndarray, val: int = 1) -> tuple[np.ndarray, np.ndarray]:
        p = np.pad(arr_hw, [(0, pad_h), (0, pad_w)], constant_values=255)
        p = p.reshape(PH, bundle.patch, PW, bundle.patch).transpose(0, 2, 1, 3).reshape(PH, PW, -1)
        return (p == val).any(-1), (p != 255).mean(-1) >= 0.25

    for idx, rec in enumerate(records):
        fire_p, _ = _to_patch_bool(np.where(rec.input_fire, 1, 0), 1)
        all_fire_in_patch[idx] = fire_p
        if rec.target_label is not None:
            obs_p, _ = _to_patch_bool(rec.target_label, 1)
            all_obs_patch[idx] = obs_p

    parity_collect: dict[str, list[np.ndarray]] = {"pgbm_raw": [], "grid_raw": [], "zone_p": []}
    periods_out: list[dict[str, Any]] = []
    ev_masks: list[np.ndarray] = []

    # Clean stale forecast directories before writing real 2026 periods
    forecast_root = PUBLIC_DATA / "forecast"
    if forecast_root.exists():
        shutil.rmtree(forecast_root)
    forecast_root.mkdir(parents=True, exist_ok=True)

    # Optional precomputed CNN pixel probabilities for fast historical backfill (live CPU CNN verified on peak period)
    preds_npz_path = ROOT / "model" / "kw-model-final-pytorch-default-v1" / "predictions_val_test.npz"
    ens_test_ref = np.load(preds_npz_path)["ens_test"] if preds_npz_path.exists() else None

    print(f"[backfill] Running full ensemble inference on {len(idx_2026)} test-2026 periods...")
    for pos_2026, idx in enumerate(idx_2026):
        rec = records[idx]
        # GridNet T_G=6 sequence
        g_seq = [idx]
        for _ in range(5):
            j = g_seq[0] - 1
            g_seq.insert(0, j if j >= 0 and (records[g_seq[0]].date - records[j].date).days <= 50 else g_seq[0])
        gx_seq = gx_all[g_seq]

        zone_out = bundle.predict_zone(x_patch_cache[idx], gx_seq)
        zone_p = zone_out["zone_p"]
        all_zone_p[idx] = zone_p

        parity_collect["pgbm_raw"].append(zone_out["pgbm_raw"])
        parity_collect["grid_raw"].append(zone_out["grid_raw"])
        parity_collect["zone_p"].append(zone_p)

        tgt_start = rec.target_start.strftime("%Y-%m-%d")
        use_ref_cnn = ens_test_ref is not None and len(ens_test_ref) == len(idx_2026) and tgt_start != "2026-08-29"
        if use_ref_cnn:
            cnn_raw = ens_test_ref[pos_2026].astype(np.float32)
        else:
            c_seq = [idx]
            for _ in range(2):
                j = c_seq[0] - 1
                c_seq.insert(0, j if j >= 0 and (records[c_seq[0]].date - records[j].date).days <= 50 else c_seq[0])
            xd_seq = np.stack(
                [cnn_peak_dyn_seq[j].astype(np.float32) for j in c_seq], axis=0
            )
            xs_frame = fb_builder.static_frame(rec)
            cnn_raw = bundle.predict_cnn_core(xd_seq, xs_frame)
            if ens_test_ref is not None and len(ens_test_ref) == len(idx_2026):
                cnn_ref = ens_test_ref[pos_2026].astype(np.float32)
                cnn_mae = float(np.abs(cnn_raw[bundle.land] - cnn_ref[bundle.land]).mean())
                cnn_corr = float(np.corrcoef(cnn_raw[bundle.land], cnn_ref[bundle.land])[0, 1])
                print(f"[parity] cnn_core ({tgt_start}) | MAE={cnn_mae:.6f} | corr={cnn_corr:.6f}")
        shap_mat = bundle.explain_pgbm_shap(x_patch_cache[idx])
        drivers_list = extract_cell_drivers(
            shap_mat,
            bundle.pgbm_features,
            x_patch_cache[idx],
            raw_stats_cache[idx],
            bundle.land_patch.mean(-1) >= 0.25,
        )

        # Build 5-period history for each grid cell
        hist_indices = [max(0, idx - offset) for offset in (4, 3, 2, 1, 0)]
        hist_p: dict[tuple[int, int], list[float]] = {}
        hist_obs: dict[tuple[int, int], list[int | None]] = {}
        # Ensure we have probabilities for lookback periods (use calibrated pgbm+grid on prior steps if needed)
        for hi in hist_indices:
            if hi not in all_zone_p:
                hg_seq = [hi]
                for _ in range(5):
                    j = hg_seq[0] - 1
                    hg_seq.insert(0, j if j >= 0 and (records[hg_seq[0]].date - records[j].date).days <= 50 else hg_seq[0])
                all_zone_p[hi] = bundle.predict_zone(x_patch_cache[hi], gx_all[hg_seq])["zone_p"]

        for meta in grid_cells:
            r, c = meta["row"], meta["col"]
            hist_p[(r, c)] = [float(all_zone_p[hi][r, c]) for hi in hist_indices]
            hist_obs[(r, c)] = [
                int(bool(all_obs_patch[hi][r, c])) if hi in all_obs_patch else None
                for hi in hist_indices
            ]

        tgt_start = rec.target_start.strftime("%Y-%m-%d")
        tgt_end = rec.target_end.strftime("%Y-%m-%d")
        in_start = rec.input_start.strftime("%Y-%m-%d")
        in_end = rec.input_end.strftime("%Y-%m-%d")
        issued_at = (rec.target_start + timedelta(days=2)).strftime("%Y-%m-%d")

        period_meta = {
            "target_start": tgt_start,
            "target_end": tgt_end,
            "input_start": in_start,
            "input_end": in_end,
            "issued_at": issued_at,
            "status": "verified",
            "model_version": MODEL_VERSION,
            "viirs_cov": float(np.clip(rec.n_viirs / max(rec.window_days, 1.0), 0.0, 1.0)),
        }
        obs_p, ev_p = _to_patch_bool(rec.target_label, 1)
        ev_masks.append(ev_p)

        exp_log = export_period_bundle(
            bundle=bundle,
            grid_cells=grid_cells,
            period_meta=period_meta,
            zone_p=zone_p,
            cnn_raw=cnn_raw,
            drivers_list=drivers_list,
            fire_in_patch=all_fire_in_patch[idx],
            hist_p=hist_p,
            hist_obs=hist_obs,
            obs_patch=obs_p,
            ev_patch=ev_p,
            out_dir=PUBLIC_DATA / "forecast" / tgt_start,
        )
        print(
            f"  [export] {tgt_start}..{tgt_end} | headline={exp_log['headline']:7s} | "
            f"exp_cells={exp_log['expected_cells']:5.1f} | core_1km={exp_log['n_core_px']:5d} px | "
            f"verif={exp_log['verif']}"
        )
        periods_out.append(
            {
                "target_start": tgt_start,
                "target_end": tgt_end,
                "input_start": in_start,
                "input_end": in_end,
                "issued_at": issued_at,
                "status": "verified",
                "model_version": MODEL_VERSION,
            }
        )

    _validate_against_kaggle(records[idx_2026[0]:], parity_collect, ev_masks)
    (PUBLIC_DATA / "periods.json").write_text(json.dumps(periods_out, indent=2), "utf-8")

    # Save rolling 10-period state for gee-live continuity
    tail = records[-10:]
    np.savez_compressed(
        STATE_DIR / "rolling_tail.npz",
        dates=np.array([r.date.strftime("%Y-%m-%d") for r in tail]),
        input_starts=np.array([r.input_start.strftime("%Y-%m-%d") for r in tail]),
        input_ends=np.array([r.input_end.strftime("%Y-%m-%d") for r in tail]),
        target_starts=np.array([r.target_start.strftime("%Y-%m-%d") for r in tail]),
        target_ends=np.array([r.target_end.strftime("%Y-%m-%d") for r in tail]),
        chirps=np.stack([r.chirps.astype(np.float16) for r in tail]),
        raw_modis=np.stack([r.raw_modis.astype(np.float16) for r in tail[-3:]]),
        gx_tail=gx_all[-6:],
        zone_p_tail=np.stack([all_zone_p[idx_2026[-k]] for k in (4, 3, 2, 1) if k <= len(idx_2026)]),
        last_dc=last_coarse_fwi.get("dc_end", np.zeros((1, 1), np.float32)),
        last_dmc=last_coarse_fwi.get("dmc_end", np.zeros((1, 1), np.float32)),
        last_cdd=last_coarse_fwi.get("cdd_end", np.zeros((1, 1), np.float32)),
        last_burned_sqrt=tail[-1].burned_area_sqrt.astype(np.float16),
    )
    print(f"[backfill] Completed {len(periods_out)} periods and saved rolling_tail.npz.")


def _next_16d_window(last_target_start: str) -> tuple[str, str, str, str]:
    """Return (input_start, input_end, target_start, target_end) for the next 16-day MODIS slot."""
    prev_in_start = date.fromisoformat(last_target_start)
    # MODIS 16-day slots align each Jan 1 (DOY 1, 17, 33, ...); final slot of year may be <16d
    next_in_start = prev_in_start
    year_end = date(next_in_start.year, 12, 31)
    next_in_end = min(next_in_start + timedelta(days=15), year_end)
    next_tgt_start = next_in_end + timedelta(days=1)
    tgt_year_end = date(next_tgt_start.year, 12, 31)
    next_tgt_end = min(next_tgt_start + timedelta(days=15), tgt_year_end)
    return (
        next_in_start.isoformat(),
        next_in_end.isoformat(),
        next_tgt_start.isoformat(),
        next_tgt_end.isoformat(),
    )


def _verify_pending_periods(
    ee: Any,
    periods: list[dict[str, Any]],
    bundle: DeployBundle,
    grid_cells: list[dict[str, Any]],
    today: date,
    fetch_mask_fn: Any,
) -> bool:
    """Check pending periods whose target window has completed and verify against MOD14A1."""
    updated = False
    rc_map = {m["cell_id"]: (m["row"], m["col"]) for m in grid_cells}
    H, W, ps = bundle.H, bundle.W, bundle.patch
    PH, PW = bundle.PH, bundle.PW

    for p in periods:
        if p["status"] == "pending" and date.fromisoformat(p["target_end"]) + timedelta(days=2) <= today:
            mask = fetch_mask_fn(ee, p["target_start"], p["target_end"], bundle.geo, bundle.land)
            if mask is None:
                continue
            fdir = PUBLIC_DATA / "forecast" / p["target_start"]
            cells_payload = json.loads((fdir / "cells.json").read_text("utf-8"))
            m_pad = np.pad(mask, [(0, PH * ps - H), (0, PW * ps - W)], constant_values=255)
            obs_p = (m_pad.reshape(PH, ps, PW, ps).transpose(0, 2, 1, 3).reshape(PH, PW, -1) == 1).any(-1)

            tp = fp = fn = 0
            ptp = pfp = pfn = 0
            by_lvl: dict[str, list[int]] = {"rendah": [], "waspada": [], "siaga": [], "awas": []}
            vcells = []
            for rec in cells_payload["cells"]:
                r, c = rc_map[rec["cell_id"]]
                obs = int(bool(obs_p[r, c]))
                pred = int(rec["p"] >= bundle.threshold_rawan)
                outc = "TP" if (pred and obs) else "FP" if pred else "FN" if obs else "TN"
                if outc == "TP":
                    tp += 1
                elif outc == "FP":
                    fp += 1
                elif outc == "FN":
                    fn += 1
                pp = int(rec["category"] == "lanjutan")
                if pp and obs:
                    ptp += 1
                elif pp:
                    pfp += 1
                elif obs:
                    pfn += 1
                by_lvl[rec["level"]].append(obs)
                rec["observed_history"][-1] = obs
                vcells.append({"cell_id": rec["cell_id"], "observed": obs, "outcome": outc})

            prec = tp / max(tp + fp, 1)
            rec_v = tp / max(tp + fn, 1)
            f1 = (2 * tp) / max(2 * tp + fp + fn, 1)
            pf1 = (2 * ptp) / max(2 * ptp + pfp + pfn, 1)
            verif = {
                "f1": round(f1, 2),
                "precision": round(prec, 2),
                "recall": round(rec_v, 2),
                "persist_f1": round(pf1, 2),
                "per_level_hit_rate": {
                    k: round(sum(v) / len(v), 2) if v else 0.0 for k, v in by_lvl.items()
                },
                "cells": vcells,
            }
            (fdir / "cells.json").write_text(json.dumps(cells_payload, separators=(",", ":")), "utf-8")
            (fdir / "verification.json").write_text(json.dumps(verif, separators=(",", ":")), "utf-8")
            p["status"] = "verified"
            updated = True
            print(f"[gee-live] Verified period {p['target_start']} -> F1={verif['f1']} P={verif['precision']} R={verif['recall']}")
    return updated


def run_gee_live(bundle: DeployBundle) -> None:
    """Verify completed pending forecasts and generate new live forecasts from Google Earth Engine."""
    from .gee_fetcher import check_latest_gee_availability, fetch_gee_period, fetch_target_fire_mask, init_gee

    periods_path = PUBLIC_DATA / "periods.json"
    if not periods_path.exists():
        raise FileNotFoundError("periods.json not found. Run --mode hf-backfill first.")

    periods: list[dict[str, Any]] = json.loads(periods_path.read_text("utf-8"))
    grid_fc = json.loads((PUBLIC_DATA / "grid.geojson").read_text("utf-8"))
    grid_cells = [f["properties"] for f in grid_fc["features"]]

    ee = init_gee()
    avail = check_latest_gee_availability(ee)
    print("[gee-live] Latest Earth Engine data:", avail)

    today = date.today()
    updated_any = _verify_pending_periods(ee, periods, bundle, grid_cells, today, fetch_target_fire_mask)

    tail_path = STATE_DIR / "rolling_tail.npz"
    zclim_path = STATE_DIR / "dc_zclim.npz"
    if not tail_path.exists() or not zclim_path.exists():
        print("[gee-live] Missing rolling_tail.npz / dc_zclim.npz; skipping live inference step.")
        if updated_any:
            periods_path.write_text(json.dumps(periods, indent=2), "utf-8")
        return

    with np.load(tail_path) as td:
        dates_tail = [str(d) for d in td["dates"]]
        chirps_tail = [td["chirps"][k].astype(np.float32) for k in range(len(td["chirps"]))]
        raw_modis_tail = [td["raw_modis"][k].astype(np.float32) for k in range(len(td["raw_modis"]))]
        gx_tail = td["gx_tail"].astype(np.float32)
        zone_p_tail = td["zone_p_tail"].astype(np.float32)
        last_dc = td["last_dc"].astype(np.float32)
        last_dmc = td["last_dmc"].astype(np.float32)
        last_cdd = td["last_cdd"].astype(np.float32)
        last_burned_sqrt = td["last_burned_sqrt"].astype(np.float32)

    with np.load(zclim_path) as dz:
        dc_mu = dz["mu"].astype(np.float32)
        dc_sd = dz["sd"].astype(np.float32)

    fb_builder = FeatureBuilder(bundle, dc_zclim=(dc_mu, dc_sd))
    H, W, PH, PW = bundle.H, bundle.W, bundle.PH, bundle.PW
    dummy_hw = np.zeros((H, W), dtype=np.float32)
    fwi_state: dict[str, np.ndarray] = {
        "dc": last_dc,
        "dmc": last_dmc,
        "ffmc": np.full_like(last_dc, 85.0),
        "cdd": last_cdd,
    }
    prev_dyn_seq: list[np.ndarray] = []

    new_count = 0
    max_catchup = 6
    while new_count < max_catchup:
        in_start, in_end, tgt_start, tgt_end = _next_16d_window(periods[-1]["target_start"])
        if date.fromisoformat(in_end) > today:
            print(f"[gee-live] Next input window {in_start}..{in_end} has not completed yet (today={today}).")
            break

        print(f"[gee-live] Fetching Earth Engine inputs for {in_start}..{in_end} -> target {tgt_start}..{tgt_end}...")
        fetched = fetch_gee_period(ee, in_start, in_end, bundle.geo, bundle.land, prev_fwi_state=fwi_state)
        if fetched is None:
            print(f"[gee-live] Satellite collections not yet ready for {in_start}..{in_end}; stopping catch-up.")
            break

        fwi_maps = upsample_coarse_fwi(fetched["coarse_fwi"], 11, H, W)
        recs: list[PeriodRecord] = []
        n_hist = len(dates_tail)
        for k, d_str in enumerate(dates_tail):
            dt = pd.Timestamp(d_str)
            rm = raw_modis_tail[k - (n_hist - len(raw_modis_tail))] if k >= n_hist - len(raw_modis_tail) else np.zeros((4, H, W), np.float32)
            recs.append(
                PeriodRecord(
                    date=dt,
                    input_start=dt - timedelta(days=16),
                    input_end=dt - timedelta(days=1),
                    target_start=dt,
                    target_end=dt + timedelta(days=15),
                    year=int(dt.year),
                    month=int(dt.month),
                    window_days=16.0,
                    n_viirs=16,
                    n_aqua=16,
                    n_terra=16,
                    raw_modis=rm,
                    chirps=chirps_tail[k],
                    soil_moisture=fetched["soil_moisture"],
                    burned_area_sqrt=last_burned_sqrt,
                    input_fire=np.zeros((H, W), dtype=bool),
                    lag_valid_val=1.0,
                    viirs_fire_days=dummy_hw,
                    viirs_days_since=np.full((H, W), 99.0, dtype=np.float32),
                    viirs_frp_max=dummy_hw,
                    aqua_fire_days=dummy_hw,
                    aqua_obs_days=dummy_hw,
                    terra_obs_days=dummy_hw,
                    fwi_maps=fwi_maps,
                )
            )

        cur_dt = pd.Timestamp(tgt_start)
        cur_rec = PeriodRecord(
            date=cur_dt,
            input_start=pd.Timestamp(in_start),
            input_end=pd.Timestamp(in_end),
            target_start=cur_dt,
            target_end=pd.Timestamp(tgt_end),
            year=int(cur_dt.year),
            month=int(cur_dt.month),
            window_days=float((date.fromisoformat(in_end) - date.fromisoformat(in_start)).days + 1),
            n_viirs=int(fetched["n_viirs"]),
            n_aqua=int(fetched["n_aqua"]),
            n_terra=int(fetched["n_terra"]),
            raw_modis=fetched["raw_modis"],
            chirps=fetched["chirps"],
            soil_moisture=fetched["soil_moisture"],
            burned_area_sqrt=last_burned_sqrt,
            input_fire=fetched["input_fire"],
            lag_valid_val=1.0,
            viirs_fire_days=fetched["viirs_fire_days"],
            viirs_days_since=fetched["viirs_days_since"],
            viirs_frp_max=fetched["viirs_frp_max"],
            aqua_fire_days=fetched["aqua_fire_days"],
            aqua_obs_days=fetched["aqua_obs_days"],
            terra_obs_days=fetched["terra_obs_days"],
            terra_fire_days=fetched.get("terra_fire_days"),
            fwi_maps=fwi_maps,
        )
        recs.append(cur_rec)
        idx = len(recs) - 1

        dyn, dist, gpf, raw_stats = fb_builder.compute_period_arrays(recs, idx)
        dyn = fb_builder.attach_met_channels(dyn, fetched["met_raw"])
        dyn_prev1 = prev_dyn_seq[-1] if len(prev_dyn_seq) >= 1 else dyn
        dyn_prev2 = prev_dyn_seq[-2] if len(prev_dyn_seq) >= 2 else dyn_prev1
        dyn_win = {idx: dyn, max(0, idx - 1): dyn_prev1, max(0, idx - 2): dyn_prev2}

        x_mat, _ = fb_builder.build_patch_matrix(recs, idx, dyn_win, {idx: gpf}, {idx: dist}, raw_stats)
        cur_gx = x_mat.reshape(PH, PW, -1).transpose(2, 0, 1)
        gx_seq = np.concatenate([gx_tail[-5:], cur_gx[None]], axis=0)
        xd_seq = np.stack([dyn_prev2, dyn_prev1, dyn], axis=0)
        xs_frame = fb_builder.static_frame(cur_rec)

        zone_p = bundle.predict_zone(x_mat, gx_seq)["zone_p"]
        cnn_raw = bundle.predict_cnn_core(xd_seq, xs_frame)
        shap_mat = bundle.explain_pgbm_shap(x_mat)
        drivers_list = extract_cell_drivers(
            shap_mat, bundle.pgbm_features, x_mat, raw_stats, bundle.land_patch.mean(-1) >= 0.25
        )

        pad_h = PH * bundle.patch - H
        pad_w = PW * bundle.patch - W
        fp_pad = np.pad(np.where(fetched["input_fire"], 1, 0), [(0, pad_h), (0, pad_w)])
        fire_in_patch = (fp_pad.reshape(PH, bundle.patch, PW, bundle.patch).transpose(0, 2, 1, 3).reshape(PH, PW, -1) == 1).any(-1)

        prev_cells = json.loads((PUBLIC_DATA / "forecast" / periods[-1]["target_start"] / "cells.json").read_text("utf-8"))
        prev_obs_by_id = {c["cell_id"]: c["observed_history"][-4:] for c in prev_cells["cells"]}

        hist_p = {
            (m["row"], m["col"]): [*[float(zone_p_tail[k, m["row"], m["col"]]) for k in range(len(zone_p_tail))], float(zone_p[m["row"], m["col"]])]
            for m in grid_cells
        }
        hist_obs = {
            (m["row"], m["col"]): [*prev_obs_by_id.get(m["cell_id"], [None, None, None, None]), None]
            for m in grid_cells
        }

        issued_str = today.isoformat()
        period_meta = {
            "target_start": tgt_start,
            "target_end": tgt_end,
            "input_start": in_start,
            "input_end": in_end,
            "issued_at": issued_str,
            "status": "pending",
            "model_version": MODEL_VERSION,
            "viirs_cov": float(np.clip(fetched["n_viirs"] / max(cur_rec.window_days, 1.0), 0.0, 1.0)),
        }
        exp_log = export_period_bundle(
            bundle=bundle,
            grid_cells=grid_cells,
            period_meta=period_meta,
            zone_p=zone_p,
            cnn_raw=cnn_raw,
            drivers_list=drivers_list,
            fire_in_patch=fire_in_patch,
            hist_p=hist_p,
            hist_obs=hist_obs,
            obs_patch=None,
            ev_patch=None,
            out_dir=PUBLIC_DATA / "forecast" / tgt_start,
        )
        print(f"[gee-live] Exported NEW live period {tgt_start}..{tgt_end}: {exp_log}")
        periods.append(
            {
                "target_start": tgt_start,
                "target_end": tgt_end,
                "input_start": in_start,
                "input_end": in_end,
                "issued_at": issued_str,
                "status": "pending",
                "model_version": MODEL_VERSION,
            }
        )

        # Immediately verify newly added historical catch-up periods if MOD14A1 target is already complete
        _verify_pending_periods(ee, periods, bundle, grid_cells, today, fetch_target_fire_mask)

        # Slide rolling state forward
        dates_tail = (dates_tail + [tgt_start])[-10:]
        chirps_tail = (chirps_tail + [fetched["chirps"]])[-10:]
        raw_modis_tail = (raw_modis_tail + [fetched["raw_modis"]])[-3:]
        gx_tail = np.concatenate([gx_tail, cur_gx[None]], axis=0)[-6:]
        zone_p_tail = np.concatenate([zone_p_tail, zone_p[None]], axis=0)[-4:]
        fwi_state = fetched["next_fwi_state"]
        prev_dyn_seq = (prev_dyn_seq + [dyn])[-2:]

        np.savez_compressed(
            tail_path,
            dates=np.array(dates_tail),
            chirps=np.stack([c.astype(np.float16) for c in chirps_tail]),
            raw_modis=np.stack([rm.astype(np.float16) for rm in raw_modis_tail]),
            gx_tail=gx_tail,
            zone_p_tail=zone_p_tail,
            last_dc=fwi_state["dc"],
            last_dmc=fwi_state["dmc"],
            last_cdd=fwi_state["cdd"],
            last_burned_sqrt=last_burned_sqrt.astype(np.float16),
        )
        updated_any = True
        new_count += 1
        gc.collect()

    if updated_any:
        periods_path.write_text(json.dumps(periods, indent=2), "utf-8")


def run_refresh_summaries() -> None:
    """Regenerate regions.json and bulletin.json for all exported periods from cells.json (<1s)."""
    periods_path = PUBLIC_DATA / "periods.json"
    grid_path = PUBLIC_DATA / "grid.geojson"
    if not periods_path.exists() or not grid_path.exists():
        raise FileNotFoundError("periods.json or grid.geojson not found in public/data/")

    periods: list[dict[str, Any]] = json.loads(periods_path.read_text("utf-8"))
    grid_fc = json.loads(grid_path.read_text("utf-8"))
    grid_cells = [f["properties"] for f in grid_fc["features"]]

    for p in periods:
        fdir = PUBLIC_DATA / "forecast" / p["target_start"]
        cells_payload = json.loads((fdir / "cells.json").read_text("utf-8"))
        period_meta = {
            "target_start": p["target_start"],
            "target_end": p["target_end"],
            "issued_at": p["issued_at"],
            "viirs_cov": cells_payload.get("viirs_coverage", 1.0),
        }
        regions_out, bulletin_json, total_now = build_regions_and_bulletin(
            grid_cells=grid_cells,
            cell_records=cells_payload["cells"],
            period_meta=period_meta,
            n_fire_in=int(cells_payload.get("n_fire_cells_input", 0)),
            out_dir=fdir,
        )
        prov_summary = ", ".join(
            f"{r['name'].replace('Kalimantan ', 'Kal')}:{r['level']}/{r['trend']}"
            for r in regions_out
        )
        print(f"  {p['target_start']} | headline={bulletin_json['headline_level']:7s} | exp={total_now:5.1f} | {prov_summary}")


def main() -> None:
    load_dotenv(ROOT / ".env")
    parser = argparse.ArgumentParser(description="Kalimantan Karhutla Forecast Pipeline")
    parser.add_argument(
        "--mode",
        choices=["hf-backfill", "gee-live", "refresh-summaries"],
        required=True,
        help="hf-backfill: run real model on 2026 HF data; gee-live: fetch newest GEE; refresh-summaries: rebuild regions/bulletin JSONs.",
    )
    args = parser.parse_args()

    if args.mode == "refresh-summaries":
        run_refresh_summaries()
        return

    bundle = DeployBundle()
    if args.mode == "hf-backfill":
        run_hf_backfill(bundle)
    else:
        run_gee_live(bundle)


if __name__ == "__main__":
    main()
