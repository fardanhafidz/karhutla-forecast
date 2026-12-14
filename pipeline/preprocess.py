"""Feature preprocessing matching kalimantan-wildfire-modeling.ipynb for inference."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd
from scipy import ndimage


@dataclass
class PeriodRecord:
    """Raw satellite/reanalysis inputs for a single 16-day forecast period."""

    date: pd.Timestamp
    input_start: pd.Timestamp
    input_end: pd.Timestamp
    target_start: pd.Timestamp
    target_end: pd.Timestamp
    year: int
    month: int
    window_days: float
    n_viirs: int
    n_aqua: int
    n_terra: int
    raw_modis: np.ndarray        # [4, H, W] float32 (ndvi, lst, et, pet) with physical NaNs
    chirps: np.ndarray           # [H, W] float32
    soil_moisture: np.ndarray    # [H, W] float32
    burned_area_sqrt: np.ndarray # [H, W] float32 sqrt(clipped burned area)
    input_fire: np.ndarray       # [H, W] bool (Terra MOD14A1 in input window)
    lag_valid_val: float         # 1.0 (exact) | 0.5 (stale <= 16d) | 0.0 (none)
    viirs_fire_days: np.ndarray  # [H, W] float32
    viirs_days_since: np.ndarray # [H, W] float32
    viirs_frp_max: np.ndarray    # [H, W] float32
    aqua_fire_days: np.ndarray   # [H, W] float32
    aqua_obs_days: np.ndarray    # [H, W] float32
    terra_obs_days: np.ndarray   # [H, W] float32
    fwi_maps: dict[str, np.ndarray]  # HxW upsampled maps: dc_end, dmc_end, bui_end, fwi_mean, fwi_max, cdd_end, rain30, rain60
    terra_fire_days: np.ndarray | None = None  # [H, W] float32 for exact viirs_only_px
    target_label: np.ndarray | None = None  # [H, W] uint8 (0/1/255) if verified


def compute_dc_zclim_from_npz(
    npz_path: str,
    df_dates: pd.Series,
    train_years: list[int],
    land: np.ndarray,
    H: int,
    W: int,
) -> tuple[np.ndarray, np.ndarray]:
    """
    Reproduce exact training-year monthly mean/std for log1p(dc_end) from drought_coarse.npz.
    Used so dc_z_mean matches notebook cell 13 verbatim.
    """
    zf = np.load(npz_path)
    names = [str(x) for x in zf["names"]]
    kf = int(zf["k"])
    ff = zf["feats"].astype(np.float32)
    fd = {str(d): k for k, d in enumerate(zf["dates"])}

    # Nearest-land fill matching notebook cell 13 line 525-526
    good = (np.nanmax(ff[:, names.index("rain30")], 0) > 0) & np.isfinite(ff).all((0, 1))
    _, (iy, ix) = ndimage.distance_transform_edt(~good, return_indices=True)
    ff = ff[:, :, iy, ix]

    dc_idx = names.index("dc_end")
    s1 = np.zeros((13, H, W), dtype=np.float64)
    s2 = np.zeros((13, H, W), dtype=np.float64)
    cnt = np.zeros(13, dtype=np.float64)
    train_set = set(int(y) for y in train_years)

    for dt in pd.to_datetime(df_dates):
        if int(dt.year) not in train_set:
            continue
        key = dt.strftime("%Y%m%d")
        if key not in fd:
            continue
        coarse = np.log1p(np.maximum(ff[fd[key], dc_idx], 0.0))
        dcl = ndimage.uniform_filter(np.repeat(np.repeat(coarse, kf, 0), kf, 1), kf, mode="nearest")[:H, :W]
        m = int(dt.month)
        s1[m] += dcl
        s2[m] += dcl.astype(np.float64) ** 2
        cnt[m] += 1.0

    mu = s1 / np.maximum(cnt, 1.0)[:, None, None]
    sd = np.sqrt(np.maximum(s2 / np.maximum(cnt, 1.0)[:, None, None] - mu ** 2, 0.0))
    sd = np.maximum(sd, np.nanmedian(sd[1:][:, land]) * 0.25 + 1e-3)
    return mu.astype(np.float32), sd.astype(np.float32)


def upsample_coarse_fwi(
    coarse_dict: dict[str, np.ndarray],
    kf: int,
    H: int,
    W: int,
) -> dict[str, np.ndarray]:
    """Nearest-valid fill + block-repeat + uniform smoothing matching notebook cell 13."""
    rain30 = coarse_dict["rain30"]
    all_finite = np.ones_like(rain30, dtype=bool)
    for arr in coarse_dict.values():
        all_finite &= np.isfinite(arr)
    good = (rain30 > 0) & all_finite
    if not good.all():
        if good.any():
            _, (iy, ix) = ndimage.distance_transform_edt(~good, return_indices=True)
        else:
            iy, ix = np.indices(rain30.shape)
    else:
        iy = ix = None

    out: dict[str, np.ndarray] = {}
    for k, arr in coarse_dict.items():
        a = arr[iy, ix] if iy is not None else arr
        a = np.nan_to_num(a.astype(np.float32), nan=0.0)
        up = ndimage.uniform_filter(np.repeat(np.repeat(a, kf, 0), kf, 1), kf, mode="nearest")[:H, :W]
        out[k] = up.astype(np.float32)
    return out


class FeatureBuilder:
    """Computes CNN dynamic/static tensors and 56 patch features over a chronological list of PeriodRecords."""

    def __init__(self, bundle: Any, dc_zclim: tuple[np.ndarray, np.ndarray] | None = None):
        self.b = bundle
        self.H, self.W = bundle.H, bundle.W
        self.PH, self.PW, self.PS = bundle.PH, bundle.PW, bundle.patch
        self.land = bundle.land
        self.cfg = bundle.preproc_cfg
        self.scaler = self.cfg["scaler_robust_median_iqr"]
        self.clip_val = float(self.cfg["clip"])
        self.clip_dz = float(self.cfg["clip_drought_z"])
        self.vpd_med = float(self.cfg["vpd_median"])
        self.vpd_iqr = float(self.cfg["vpd_iqr"])
        self.wind_std = float(self.cfg["wind_std"])
        self.dc_zclim = dc_zclim

        self.pad_h = self.PH * self.PS - self.H
        self.pad_w = self.PW * self.PS - self.W

    def _pt(self, a: np.ndarray, fill: float = 0.0) -> np.ndarray:
        ap = np.pad(a, [(0, self.pad_h), (0, self.pad_w)], constant_values=fill)
        return (
            ap.reshape(self.PH, self.PS, self.PW, self.PS)
            .transpose(0, 2, 1, 3)
            .reshape(self.PH, self.PW, -1)
        )

    def _pmean(self, a: np.ndarray) -> np.ndarray:
        return self._pt(np.where(self.land, a, 0.0)).sum(-1) / self.b.n_land_patch

    @staticmethod
    def _nbr_sum(a: np.ndarray) -> np.ndarray:
        return ndimage.uniform_filter(a, 3, mode="constant") * 9.0

    def static_frame(self, rec: PeriodRecord) -> np.ndarray:
        """Build [21, H, W] static frame matching notebook cell 15."""
        # static_2026 covers 13 channels (peat, clim, clim_smooth, lc 8x, forest_loss, land)
        st = self.b.static_2026.astype(np.float32)
        ba = rec.burned_area_sqrt[None].astype(np.float32)
        doy = float(rec.target_start.dayofyear)
        ang = 2.0 * np.pi * doy / 365.25
        sc = np.empty((2, self.H, self.W), dtype=np.float32)
        sc[0] = np.sin(ang)
        sc[1] = np.cos(ang)
        gst = self.b.gee_static_2026.astype(np.float32)
        return np.concatenate([st, ba, sc, gst], axis=0)

    def compute_period_arrays(
        self,
        records: list[PeriodRecord],
        idx: int,
    ) -> tuple[np.ndarray, np.ndarray, dict[str, np.ndarray], dict[str, np.ndarray]]:
        """
        Compute CNN dynamic frame [26, H, W], raw stats dict, and GPF patch dict for records[idx].
        """
        rec = records[idx]
        H, W = self.H, self.W
        land = self.land
        mon = int(rec.date.month)

        # 1. Impute NDVI, LST, ET, PET: ffill <= 32 days -> pixclim[month] -> land median
        filled: list[tuple[np.ndarray, np.ndarray]] = []
        for b in range(4):
            a = rec.raw_modis[b].astype(np.float32).copy()
            miss = np.isnan(a)
            for j in (idx - 1, idx - 2):
                if j >= 0 and (rec.date - records[j].date).days <= 32:
                    prev = records[j].raw_modis[b].astype(np.float32)
                    np.copyto(a, prev, where=np.isnan(a))
            pclim = self.b.pixclim[mon, b].astype(np.float32)
            np.copyto(a, pclim, where=np.isnan(a))
            valid_land = a[land]
            med = float(np.nanmedian(valid_land)) if np.isfinite(valid_land).any() else 0.0
            a[np.isnan(a)] = med
            filled.append((a, miss.astype(np.float32)))

        (ndvi, mn), (lst, ml), (et, me), (pet, _) = filled
        lst_mu = float(lst[land].mean())
        lst_sd = float(lst[land].std()) + 1e-6
        lst_z = (lst - lst_mu) / lst_sd

        # 2. Rain48 & Soil moisture
        rain_win = [
            records[j].chirps.astype(np.float32)
            for j in range(max(0, idx - 2), idx + 1)
            if (rec.date - records[j].date).days <= 32
        ]
        rain48 = np.nan_to_num(sum(rain_win) * 3.0 / max(len(rain_win), 1))
        ch_cur = np.log1p(np.maximum(np.nan_to_num(rec.chirps.astype(np.float32)), 0.0))
        rain48_log = np.log1p(np.maximum(rain48, 0.0))

        sm = rec.soil_moisture.astype(np.float32).copy()
        sm_land = sm[land]
        sm_med = float(np.nanmedian(sm_land)) if np.isfinite(sm_land).any() else 0.41
        sm[np.isnan(sm)] = sm_med

        # 3. Fire lag features from input_fire
        fire = rec.input_fire.astype(bool) & land
        if rec.lag_valid_val > 0.0:
            dist = (
                ndimage.distance_transform_edt(~fire).astype(np.float32)
                if fire.any()
                else np.full((H, W), 300.0, dtype=np.float32)
            )
            dens = ndimage.uniform_filter(fire.astype(np.float32), 21) * 441.0
            lagv = float(rec.lag_valid_val)
        else:
            fire = np.zeros((H, W), dtype=bool)
            dist = np.full((H, W), 300.0, dtype=np.float32)
            dens = np.zeros((H, W), dtype=np.float32)
            lagv = 0.0

        # Scale channels 0..6
        def scale_ch(name: str, arr: np.ndarray) -> np.ndarray:
            med, iqr = self.scaler[name]
            return np.clip((arr - float(med)) / float(iqr), -self.clip_val, self.clip_val)

        dyn = np.zeros((26, H, W), dtype=np.float32)
        dyn[0] = scale_ch("ndvi", ndvi)
        dyn[1] = np.clip(lst_z, -self.clip_val, self.clip_val)
        dyn[2] = scale_ch("pet", pet)
        dyn[3] = scale_ch("et_pet", et / np.maximum(pet, 1e-3))
        dyn[4] = scale_ch("chirps", ch_cur)
        dyn[5] = scale_ch("rain48", rain48_log)
        dyn[6] = scale_ch("soil_moisture", sm)
        dyn[7] = mn
        dyn[8] = ml
        dyn[9] = me
        dyn[10] = fire.astype(np.float32)
        dyn[11] = np.log1p(np.minimum(dist, 300.0)) / np.log1p(300.0)
        dyn[12] = np.log1p(np.maximum(dens, 0.0)) / np.log(442.0)
        dyn[13] = np.full((H, W), lagv, dtype=np.float32)
        dyn[14] = np.full((H, W), np.log1p(float(fire.sum())) / np.log1p(1e5), dtype=np.float32)

        # 4. Drought z-scores (rain96_z, rain160_z, sm_z)
        def accum_chirps(k: int) -> np.ndarray:
            js = [
                j
                for j in range(max(0, idx - k + 1), idx + 1)
                if (rec.date - records[j].date).days <= 16 * k + 20
            ]
            return sum(np.nan_to_num(records[j].chirps.astype(np.float32)) for j in js) / max(len(js), 1)

        for ch_i, key, val in [
            (15, "rain96_z", accum_chirps(6)),
            (16, "rain160_z", accum_chirps(10)),
            (17, "sm_z", sm),
        ]:
            mu_m, sd_m = self.b.zclim[key]
            dyn[ch_i] = np.clip((val - mu_m[mon]) / sd_m[mon], -self.clip_dz, self.clip_dz)

        # 5. GEE dynamic channels (18..25)
        wd = float(rec.window_days)
        vd = (
            rec.viirs_fire_days.astype(np.float32) * (wd / rec.n_viirs)
            if rec.n_viirs > 0
            else np.zeros((H, W), dtype=np.float32)
        )
        ad = (
            rec.aqua_fire_days.astype(np.float32) * (wd / rec.n_aqua)
            if rec.n_aqua > 0
            else np.zeros((H, W), dtype=np.float32)
        )
        vrec = (
            np.where(
                rec.viirs_days_since >= 99,
                0.0,
                np.exp(-rec.viirs_days_since.astype(np.float32) / 4.0),
            )
            if rec.n_viirs > 0
            else np.zeros((H, W), dtype=np.float32)
        )
        vfire = vd > 0
        vdens = ndimage.uniform_filter(vfire.astype(np.float32), 21) * 441.0
        obs = (rec.aqua_obs_days.astype(np.float32) + rec.terra_obs_days.astype(np.float32)) / max(
            rec.n_aqua + rec.n_terra, 1
        )
        cloud = 1.0 - np.clip(obs, 0.0, 1.0)

        # NOTE: For CNN (member_s*.pt), vpd/u10/v10 are populated only if met rasters exist.
        # On live GEE or HF met, fill via caller if available; default clean values otherwise.
        dyn[18] = np.log1p(vd) / np.log1p(16.0)
        dyn[19] = vrec
        dyn[20] = np.log1p(vdens) / np.log(442.0)
        dyn[21] = np.log1p(ad) / np.log1p(16.0)
        dyn[22] = cloud

        dyn[:, ~land] = 0.0

        # Patch-level GEE & FWI features
        vpx = self._pt(vfire.astype(np.float32)).sum(-1)
        dcl = np.log1p(np.maximum(rec.fwi_maps["dc_end"], 0.0))
        if self.dc_zclim is not None:
            dc_mu, dc_sd = self.dc_zclim
            dc_z = np.clip((dcl - dc_mu[mon]) / dc_sd[mon], -self.clip_dz, self.clip_dz)
        else:
            dc_z = np.zeros((H, W), dtype=np.float32)

        vcov = float(np.clip(rec.n_viirs / max(wd, 1.0), 0.0, 1.0))
        td = (
            rec.terra_fire_days.astype(np.float32) * (wd / rec.n_terra)
            if rec.terra_fire_days is not None and rec.n_terra > 0
            else fire.astype(np.float32)
        )
        gpf: dict[str, np.ndarray] = {
            "viirs_px": np.log1p(vpx),
            "viirs_days": np.log1p(self._pt(vd).sum(-1)),
            "viirs_nbr": np.log1p(ndimage.uniform_filter(vpx, 3, mode="constant") * 9.0),
            "viirs_nbr5": np.log1p(ndimage.uniform_filter(vpx, 5, mode="constant") * 25.0),
            "viirs_recent_max": self._pt(vrec).max(-1),
            "viirs_frp_max": np.log1p(np.maximum(self._pt(rec.viirs_frp_max.astype(np.float32)).max(-1), 0.0)),
            "viirs_only_px": np.log1p(self._pt((vfire & (td == 0)).astype(np.float32)).sum(-1)),
            "viirs_cov": np.full((self.PH, self.PW), vcov, dtype=np.float32),
            "dc_mean": self._pmean(dcl),
            "dc_z_mean": self._pmean(dc_z),
            "dc_max": self._pt(np.where(land, dcl, 0.0)).max(-1),
        }
        for nm in ("dmc_end", "bui_end", "fwi_mean", "fwi_max", "cdd_end", "rain30", "rain60"):
            key_pm = nm.replace("_end", "") + "_pm"
            gpf[key_pm] = self._pmean(np.log1p(np.maximum(rec.fwi_maps[nm], 0.0)))

        raw_stats = {
            "viirs_days_max": self._pt(vd).max(-1),
            "viirs_px_raw": vpx,
            "dist_km_min": self._pt(np.where(land, dist, 300.0)).min(-1),
            "dc_mean_raw": self._pmean(rec.fwi_maps["dc_end"]),
            "cdd_mean_raw": self._pmean(rec.fwi_maps["cdd_end"]),
            "rain96_z": self._pmean(dyn[15]),
            "sm_z": self._pmean(dyn[17]),
            "lst_z": self._pmean(dyn[1]),
        }
        return dyn, dist, gpf, raw_stats

    def attach_met_channels(self, dyn: np.ndarray, met_raw: dict[str, np.ndarray]) -> np.ndarray:
        """Attach standardized ERA5-Land VPD, u10, v10 to dyn[23:26]."""
        land = self.land
        cleaned = {}
        for k in ("vpd", "u10", "v10"):
            a = met_raw[k].astype(np.float32).copy()
            v = a[land]
            med = float(np.nanmedian(v)) if np.isfinite(v).any() else 0.0
            a[~np.isfinite(a)] = med
            cleaned[k] = a
        dyn[23] = np.clip((cleaned["vpd"] - self.vpd_med) / self.vpd_iqr, -self.clip_val, self.clip_val)
        dyn[24] = np.clip(cleaned["u10"] / self.wind_std, -self.clip_val, self.clip_val)
        dyn[25] = np.clip(cleaned["v10"] / self.wind_std, -self.clip_val, self.clip_val)
        dyn[:, ~land] = 0.0
        return dyn

    def build_patch_matrix(
        self,
        records: list[PeriodRecord],
        idx: int,
        dyn_cache: dict[int, np.ndarray],
        gpf_cache: dict[int, dict[str, np.ndarray]],
        dist_cache: dict[int, np.ndarray],
        raw_stats: dict[str, np.ndarray],
    ) -> tuple[np.ndarray, dict[str, np.ndarray]]:
        """Build exact 56 patch features [PH*PW, 56] in manifest['pgbm']['fitur'] order."""
        rec = records[idx]
        d = dyn_cache[idx]
        land = self.land

        # T_SEQ=3 window matching notebook line 177
        seq = [idx]
        for _ in range(2):
            j = seq[0] - 1
            seq.insert(0, j if j >= 0 and (records[seq[0]].date - records[j].date).days <= 50 else seq[0])

        f: dict[str, np.ndarray] = {}
        dyn_names = self.cfg["dyn_names"]
        for c in [0, 1, 2, 3, 4, 5, 6, 15, 16, 17]:
            f[dyn_names[c]] = self._pmean(d[c])

        fire_patch_counts = []
        for k, j in enumerate(seq[::-1]):
            fc = self._pt(dyn_cache[j][10]).sum(-1)
            fire_patch_counts.append(fc)
            f[f"fire_n_t{k}"] = np.log1p(fc)
            f[f"fire_nbr_t{k}"] = np.log1p(self._nbr_sum(fc))

        f["dist_min"] = self._pt(np.where(land, d[11], 1.0)).min(-1)
        f["dens_max"] = self._pt(d[12]).max(-1)

        f0 = fire_patch_counts[0]
        f1 = fire_patch_counts[1]
        f["fire_nbr5_t0"] = np.log1p(ndimage.uniform_filter(f0, 5, mode="constant") * 25.0)
        f["fire_trend"] = np.log1p(f0) - np.log1p(f1)
        f["fire_patch_dist"] = (
            np.minimum(ndimage.distance_transform_edt(f0 == 0), 10.0)
            if (f0 > 0).any()
            else np.full((self.PH, self.PW), 10.0, dtype=np.float32)
        )

        for c in (15, 16, 17):
            nm = dyn_names[c]
            f[nm + "_nbr"] = ndimage.uniform_filter(f[nm], 3, mode="nearest")

        f["regional"] = np.full((self.PH, self.PW), float(d[14].max()), dtype=np.float32)
        f["lag_valid"] = np.full((self.PH, self.PW), float(d[13].max()), dtype=np.float32)

        st = self.static_frame(rec)
        for c, nm in [
            (0, "peat"),
            (1, "clim"),
            (2, "clim_smooth"),
            (3, "lc_forest"),
            (11, "forest_loss"),
            (13, "burned_hist"),
        ]:
            f[nm + "_mean"] = self._pmean(st[c])
        f["clim_max"] = self._pt(st[1]).max(-1)
        f["clim_nbr"] = self._nbr_sum(f["clim_mean"]) / 9.0
        f["peat_max"] = self._pt(st[0]).max(-1)
        f["season_sin"] = np.full((self.PH, self.PW), float(st[14, 0, 0]), dtype=np.float32)
        f["season_cos"] = np.full((self.PH, self.PW), float(st[15, 0, 0]), dtype=np.float32)
        f["land_frac"] = self.b.land_patch.mean(-1)

        for k, v in gpf_cache[idx].items():
            f[k] = v

        # Extra raw display metrics for SHAP explanations
        has_fire_nb = ndimage.uniform_filter((f0 > 0).astype(np.float32), 3, mode="constant") * 9.0
        has_fire_nb = np.maximum(0, np.round(has_fire_nb - (f0 > 0).astype(np.float32)))
        raw_stats["fire_nb_cells"] = has_fire_nb
        raw_stats["peat_mean"] = f["peat_mean"]
        raw_stats["clim_pct"] = self._pmean(self.b.fire_clim_train) * 100.0

        pf_order = self.b.pgbm_features
        mat = np.stack([f[name] for name in pf_order], axis=-1).reshape(self.PH * self.PW, len(pf_order)).astype(
            np.float32
        )
        return mat, f
