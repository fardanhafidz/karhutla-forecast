"""TreeSHAP-based physical driver extraction for patch-level predictions."""

from __future__ import annotations

from typing import Any

import numpy as np


# Group 56 pgbm features into distinct physical driver families so top-3 doesn't repeat
# near-duplicate features (e.g. viirs_px + viirs_nbr + viirs_days).
DRIVER_GROUPS: list[tuple[str, list[str]]] = [
    (
        "viirs",
        [
            "viirs_px",
            "viirs_days",
            "viirs_nbr",
            "viirs_nbr5",
            "viirs_recent_max",
            "viirs_frp_max",
            "viirs_only_px",
            "viirs_cov",
        ],
    ),
    (
        "fire_hist",
        [
            "fire_n_t0",
            "fire_nbr_t0",
            "fire_n_t1",
            "fire_nbr_t1",
            "fire_n_t2",
            "fire_nbr_t2",
            "dist_min",
            "dens_max",
            "fire_nbr5_t0",
            "fire_trend",
            "fire_patch_dist",
            "regional",
            "lag_valid",
        ],
    ),
    (
        "drought_fwi",
        [
            "dc_mean",
            "dc_z_mean",
            "dc_max",
            "dmc_pm",
            "bui_pm",
            "fwi_mean_pm",
            "fwi_max_pm",
            "cdd_pm",
        ],
    ),
    (
        "rain",
        [
            "rain96_z",
            "rain160_z",
            "rain96_z_nbr",
            "rain160_z_nbr",
            "chirps",
            "rain48",
            "rain30_pm",
            "rain60_pm",
        ],
    ),
    ("peat", ["peat_mean", "peat_max"]),
    (
        "weather_soil",
        ["lst_z", "pet", "et_pet", "ndvi", "soil_moisture", "sm_z", "sm_z_nbr"],
    ),
    (
        "land_clim",
        [
            "clim_mean",
            "clim_smooth_mean",
            "clim_max",
            "clim_nbr",
            "burned_hist_mean",
            "lc_forest_mean",
            "forest_loss_mean",
        ],
    ),
]


def extract_cell_drivers(
    shap_matrix: np.ndarray,
    feat_names: list[str],
    x_patch: np.ndarray,
    raw_stats: dict[str, np.ndarray],
    land_mask_patch: np.ndarray,
) -> list[list[dict[str, Any]]]:
    """
    Compute top-3 drivers per patch cell using averaged TreeSHAP contributions.

    Returns a list of length PH*PW (only populated meaningfully for land cells),
    each entry being [{'name': str, 'value': float | int}, ...] of length 3.
    """
    name_to_idx = {n: k for k, n in enumerate(feat_names)}
    n_cells = shap_matrix.shape[0]
    ph, pw = raw_stats["rain96_z"].shape

    # Precompute group contribution sums [n_cells, n_groups]
    group_scores = np.zeros((n_cells, len(DRIVER_GROUPS)), dtype=np.float32)
    for gi, (_, cols) in enumerate(DRIVER_GROUPS):
        idxs = [name_to_idx[c] for c in cols if c in name_to_idx]
        if idxs:
            group_scores[:, gi] = shap_matrix[:, idxs].sum(axis=1)

    # Flatten physical display arrays [PH*PW]
    viirs_days = raw_stats["viirs_days_max"].ravel()
    viirs_px = raw_stats["viirs_px_raw"].ravel()
    fire_nb = raw_stats["fire_nb_cells"].ravel()
    dist_km = raw_stats["dist_km_min"].ravel()
    dc_val = raw_stats["dc_mean_raw"].ravel()
    cdd_val = raw_stats["cdd_mean_raw"].ravel()
    rain96_z = raw_stats["rain96_z"].ravel()
    peat_mean = raw_stats["peat_mean"].ravel()
    sm_z = raw_stats["sm_z"].ravel()
    lst_z = raw_stats["lst_z"].ravel()
    clim_pct = raw_stats["clim_pct"].ravel()

    idx_cdd = name_to_idx.get("cdd_pm")
    idx_lst = name_to_idx.get("lst_z")
    idx_sm = name_to_idx.get("sm_z")

    land_flat = land_mask_patch.ravel()
    out: list[list[dict[str, Any]]] = [[] for _ in range(n_cells)]

    for cell_i in range(n_cells):
        if not land_flat[cell_i]:
            continue
        scores = group_scores[cell_i]
        # Rank groups by highest positive SHAP contribution (or least negative if all <= 0)
        order = np.argsort(-scores)
        drivers: list[dict[str, Any]] = []
        for gi in order[:3]:
            gname = DRIVER_GROUPS[gi][0]
            if gname == "viirs":
                vd = int(round(float(viirs_days[cell_i])))
                if vd > 0:
                    drivers.append({"name": "Hari api VIIRS (16h)", "value": vd})
                else:
                    vp = int(round(float(viirs_px[cell_i])))
                    drivers.append({"name": "Piksel api VIIRS", "value": vp})
            elif gname == "fire_hist":
                nb = int(fire_nb[cell_i])
                if nb > 0:
                    drivers.append({"name": "Sel tetangga berapi", "value": nb})
                else:
                    dk = round(float(dist_km[cell_i]), 1)
                    drivers.append({"name": "Jarak api terdekat (km)", "value": dk})
            elif gname == "drought_fwi":
                cdd_sh = shap_matrix[cell_i, idx_cdd] if idx_cdd is not None else 0.0
                dc_sh = scores[gi] - cdd_sh
                if cdd_sh > dc_sh and cdd_val[cell_i] >= 5:
                    drivers.append(
                        {"name": "Hari kering beruntun", "value": int(round(float(cdd_val[cell_i])))}
                    )
                else:
                    drivers.append(
                        {"name": "Drought Code (FWI)", "value": int(round(float(dc_val[cell_i])))}
                    )
            elif gname == "rain":
                drivers.append(
                    {"name": "Anomali hujan 96h (z)", "value": round(float(rain96_z[cell_i]), 2)}
                )
            elif gname == "peat":
                drivers.append(
                    {"name": "Fraksi lahan gambut", "value": round(float(peat_mean[cell_i]), 2)}
                )
            elif gname == "weather_soil":
                lst_sh = abs(shap_matrix[cell_i, idx_lst]) if idx_lst is not None else 0.0
                sm_sh = abs(shap_matrix[cell_i, idx_sm]) if idx_sm is not None else 0.0
                if lst_sh > sm_sh:
                    drivers.append(
                        {"name": "Anomali suhu LST (z)", "value": round(float(lst_z[cell_i]), 2)}
                    )
                else:
                    drivers.append(
                        {"name": "Anomali kelengasan tanah (z)", "value": round(float(sm_z[cell_i]), 2)}
                    )
            else:
                drivers.append(
                    {"name": "Histori api tahunan (%)", "value": round(float(clim_pct[cell_i]), 2)}
                )
        out[cell_i] = drivers

    return out
