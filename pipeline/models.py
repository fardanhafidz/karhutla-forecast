"""Model definitions and inference bundle loader for Kalimantan wildfire forecast."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F


class ConvLSTMCell(nn.Module):
    def __init__(self, cin: int, ch: int, k: int = 3):
        super().__init__()
        self.ch = ch
        self.conv = nn.Conv2d(cin + ch, 4 * ch, k, padding=k // 2)

    def forward(self, x: torch.Tensor, h: torch.Tensor, c: torch.Tensor):
        i, f, o, g = self.conv(torch.cat([x, h], 1)).chunk(4, 1)
        c = torch.sigmoid(f) * c + torch.sigmoid(i) * torch.tanh(g)
        return torch.sigmoid(o) * torch.tanh(c), c


class ConvLSTM(nn.Module):
    def __init__(self, cin: int, ch: int):
        super().__init__()
        self.cell = ConvLSTMCell(cin, ch)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        b, t, _, hh, ww = x.shape
        h = x.new_zeros(b, self.cell.ch, hh, ww)
        c = h.clone()
        for step in range(t):
            h, c = self.cell(x[:, step], h, c)
        return h


class PaperNet(nn.Module):
    def __init__(self, cd: int, cs: int):
        super().__init__()
        self.lstm = ConvLSTM(cd + cs, 32)
        self.post = nn.Sequential(
            nn.BatchNorm2d(32),
            nn.Dropout2d(0.3),
            nn.Conv2d(32, 64, 3, padding=1),
            nn.ReLU(),
            nn.BatchNorm2d(64),
            nn.Dropout2d(0.3),
            nn.Conv2d(64, 32, 3, padding=1),
            nn.ReLU(),
            nn.BatchNorm2d(32),
            nn.Conv2d(32, 1, 1),
        )

    def forward(self, xd: torch.Tensor, xs: torch.Tensor) -> torch.Tensor:
        t = xd.shape[1]
        x = torch.cat([xd, xs[:, None].expand(-1, t, -1, -1, -1)], 2)
        return self.post(self.lstm(x))[:, 0]


class HybridNet(PaperNet):
    def __init__(self, cd: int, cs: int):
        super().__init__(cd, cs)
        self.wide = nn.Sequential(
            nn.Conv2d(cd + cs, 32, 1),
            nn.ReLU(),
            nn.Conv2d(32, 1, 1),
        )

    def forward(self, xd: torch.Tensor, xs: torch.Tensor) -> torch.Tensor:
        return super().forward(xd, xs) + self.wide(torch.cat([xd[:, -1], xs], 1))[:, 0]


class CtxHybridNet(HybridNet):
    def __init__(self, cd: int, cs: int):
        super().__init__(cd, cs)
        self.ctx = nn.ModuleList(
            [nn.Sequential(nn.Conv2d(32, 16, 1), nn.ReLU()) for _ in (8, 32)]
        )
        self.post[2] = nn.Conv2d(64, 64, 3, padding=1)

    def forward(self, xd: torch.Tensor, xs: torch.Tensor) -> torch.Tensor:
        t = xd.shape[1]
        h = self.lstm(torch.cat([xd, xs[:, None].expand(-1, t, -1, -1, -1)], 2))
        hb = self.post[1](self.post[0](h))
        ctx = [
            F.interpolate(
                m(F.avg_pool2d(hb, s, s, ceil_mode=True)),
                size=h.shape[-2:],
                mode="bilinear",
                align_corners=False,
            )
            for m, s in zip(self.ctx, (8, 32))
        ]
        x = torch.cat([hb] + ctx, 1)
        for layer in list(self.post)[2:]:
            x = layer(x)
        return x[:, 0] + self.wide(torch.cat([xd[:, -1], xs], 1))[:, 0]


class Wrapped(nn.Module):
    def __init__(self, exp: dict[str, Any]):
        super().__init__()
        self.register_buffer("di", torch.tensor(exp["dyn"], dtype=torch.long))
        self.register_buffer("si", torch.tensor(exp["sta"], dtype=torch.long))
        net_map = {"paper": PaperNet, "hybrid": HybridNet, "ctx": CtxHybridNet}
        self.net = net_map[exp["net"]](len(exp["dyn"]), len(exp["sta"]))
        self.mil_b = nn.Parameter(torch.zeros(1))

    def forward(self, xd: torch.Tensor, xs: torch.Tensor) -> torch.Tensor:
        return self.net(xd.index_select(2, self.di), xs.index_select(1, self.si))


class _ConvGRU(nn.Module):
    def __init__(self, c: int, h: int):
        super().__init__()
        self.h = h
        self.zr = nn.Conv2d(c + h, 2 * h, 3, padding=1)
        self.c = nn.Conv2d(c + h, h, 3, padding=1)

    def forward(self, x: torch.Tensor, h: torch.Tensor) -> torch.Tensor:
        z, r = torch.sigmoid(self.zr(torch.cat([x, h], 1))).chunk(2, 1)
        return (1 - z) * h + z * torch.tanh(self.c(torch.cat([x, r * h], 1)))


class GridNet(nn.Module):
    def __init__(self, cin: int = 56, h: int = 32, glob: bool = True):
        super().__init__()
        self.enc = nn.Sequential(
            nn.Conv2d(cin, h, 1),
            nn.GELU(),
            nn.Dropout2d(0.1),
            nn.Conv2d(h, h, 1),
        )
        self.gru = _ConvGRU(h, h)
        self.glob = (
            nn.Sequential(nn.Linear(h, h), nn.GELU(), nn.Linear(h, h)) if glob else None
        )
        self.head = nn.Sequential(
            nn.Conv2d(2 * h, h, 3, padding=1),
            nn.GELU(),
            nn.Dropout2d(0.1),
            nn.Conv2d(h, h, 3, padding=2, dilation=2),
            nn.GELU(),
            nn.Conv2d(h, 1, 1),
        )

    def forward(self, x: torch.Tensor, land: torch.Tensor) -> torch.Tensor:
        b, t, _, hh, ww = x.shape
        h = x.new_zeros(b, self.gru.h, hh, ww)
        for step in range(t):
            h = self.gru(self.enc(x[:, step]), h)
        z = h
        if self.glob is not None:
            g = (h * land).sum((2, 3)) / land.sum((2, 3))
            z = h + self.glob(g)[:, :, None, None]
        return self.head(torch.cat([z, h], 1))[:, 0]


def _iso_interp(scores: np.ndarray, iso_dict: dict[str, Any]) -> np.ndarray:
    """Apply isotonic calibration stored as (iso_x, iso_y) without pickle sensitivity."""
    xs = np.asarray(iso_dict["iso_x"], dtype=np.float64)
    ys = np.asarray(iso_dict["iso_y"], dtype=np.float64)
    s = np.clip(scores.astype(np.float64), xs[0], xs[-1])
    return np.interp(s, xs, ys).astype(np.float32)


class DeployBundle:
    """Loads all artifacts from deploy/ and exposes CPU inference methods."""

    def __init__(self, deploy_dir: str | Path | None = None, device: str = "cpu"):
        if deploy_dir is None:
            deploy_dir = os.environ.get(
                "MODEL_DEPLOY_DIR",
                "model/kw-model-final-pytorch-default-v1/deploy",
            )
        self.root = Path(deploy_dir)
        self.device = torch.device(device)

        self.manifest = json.loads((self.root / "manifest.json").read_text("utf-8"))
        self.preproc_cfg = json.loads(
            (self.root / "preprocess" / "preprocess.json").read_text("utf-8")
        )
        self.calib_cfg = json.loads(
            (self.root / "calibration" / "calibration.json").read_text("utf-8")
        )
        self.geo = json.loads((self.root / "static" / "geo.json").read_text("utf-8"))

        self.H = int(self.geo["H"])
        self.W = int(self.geo["W"])
        self.patch = int(self.geo["patch"])
        self.PH, self.PW = int(self.geo["grid_patch"][0]), int(self.geo["grid_patch"][1])
        self.HP = (self.H + 3) // 4 * 4
        self.WP = (self.W + 3) // 4 * 4

        # Thresholds
        self.threshold_rawan = float(self.calib_cfg["threshold_rawan"])
        limits = self.calib_cfg["batas_bawah_tingkat_risiko"]
        self.waspada_min = float(limits["Waspada"])
        self.siaga_min = float(limits["Siaga"])
        self.awas_min = float(limits["Awas"])
        self.threshold_pix = float(self.manifest["cnn"]["threshold_piksel_zona_inti"])

        # Static masks & reference arrays
        self.land = np.load(self.root / "static" / "land_mask.npy").astype(bool)
        self.static_2026 = np.load(self.root / "static" / "static_2026.npy")
        self.gee_static_2026 = np.load(self.root / "static" / "gee_static_2026.npy")
        self.fire_clim_train = np.load(
            self.root / "static" / "fire_climatology_train.npy"
        ).astype(np.float32)

        # Patch land mask for GridNet
        pad_h = self.PH * self.patch - self.H
        pad_w = self.PW * self.patch - self.W
        land_p = np.pad(self.land.astype(np.float32), [(0, pad_h), (0, pad_w)])
        land_p = (
            land_p.reshape(self.PH, self.patch, self.PW, self.patch)
            .transpose(0, 2, 1, 3)
            .reshape(self.PH, self.PW, -1)
        )
        self.land_patch = land_p
        self.n_land_patch = np.maximum(land_p.sum(-1), 1.0)
        self.gland = torch.tensor(
            (land_p.mean(-1) > 0).astype(np.float32), device=self.device
        )[None, None]

        # Preprocessing climatologies
        self.pixclim = np.load(self.root / "preprocess" / "pixclim_ndvi_lst_et_pet.npy")
        self.zclim = {
            k: (
                np.load(self.root / "preprocess" / f"zclim_{k}_mu.npy").astype(
                    np.float32
                ),
                np.load(self.root / "preprocess" / f"zclim_{k}_sd.npy").astype(
                    np.float32
                ),
            )
            for k in ("rain96_z", "rain160_z", "sm_z")
        }

        # Load LightGBM pgbm bags
        self.pgbms = [
            lgb.Booster(model_file=str(self.root / "pgbm" / f"pgbm_bag{k}.txt"))
            for k in range(int(self.manifest["pgbm"]["n_bags"]))
        ]
        self.pgbm_features: list[str] = list(self.manifest["pgbm"]["fitur"])

        # Load GridNet seeds + normalization stats
        g_cfg = self.manifest["grid"]
        self.grid_models: list[tuple[GridNet, np.ndarray, np.ndarray]] = []
        for s in range(int(g_cfg["n_seeds"])):
            m = GridNet(
                cin=int(g_cfg["cin"]),
                h=int(g_cfg["h"]),
                glob=bool(g_cfg["glob"]),
            ).to(self.device)
            sd = torch.load(
                self.root / "grid" / f"grid_s{s}.pt",
                map_location=self.device,
                weights_only=True,
            )
            m.load_state_dict(sd)
            m.eval()
            mu = np.load(self.root / "grid" / f"grid_s{s}_mu.npy").astype(np.float32)
            std = np.load(self.root / "grid" / f"grid_s{s}_sd.npy").astype(np.float32)
            self.grid_models.append((m, mu, std))

        # Lazy-load CNN ensemble only when requested (saves ~0.5s & memory if only checking zone)
        self._cnn_models: list[Wrapped] | None = None

    @property
    def cnn_models(self) -> list[Wrapped]:
        if self._cnn_models is None:
            c_cfg = self.manifest["cnn"]
            models: list[Wrapped] = []
            for s in range(int(c_cfg["n_members"])):
                m = Wrapped(c_cfg["exp"]).to(self.device)
                sd = torch.load(
                    self.root / "cnn" / f"member_s{s}.pt",
                    map_location=self.device,
                    weights_only=True,
                )
                m.load_state_dict(sd)
                m.eval()
                models.append(m)
            self._cnn_models = models
        return self._cnn_models

    def calibrate(self, name: str, raw: np.ndarray) -> np.ndarray:
        iso = self.calib_cfg["kalibrator"][name]
        return _iso_interp(raw.ravel(), iso).reshape(raw.shape)

    def predict_pgbm(self, x_patch: np.ndarray) -> np.ndarray:
        """Predict raw patch probabilities [PH, PW] from [PH*PW, 56] features."""
        preds = np.mean([m.predict(x_patch) for m in self.pgbms], axis=0)
        return preds.reshape(self.PH, self.PW).astype(np.float32)

    def explain_pgbm_shap(self, x_patch: np.ndarray) -> np.ndarray:
        """Compute native LightGBM TreeSHAP contributions [PH*PW, 56] averaged over bags."""
        contribs = [m.predict(x_patch, pred_contrib=True)[:, :-1] for m in self.pgbms]
        return np.mean(contribs, axis=0).astype(np.float32)

    @torch.no_grad()
    def predict_grid(self, gx_seq: np.ndarray) -> np.ndarray:
        """Predict raw GridNet probabilities [PH, PW] from gx_seq [T_G, 56, PH, PW]."""
        out = []
        land = self.gland.expand(1, -1, -1, -1)
        for m, mu, sd in self.grid_models:
            x = np.nan_to_num((gx_seq - mu[None]) / sd[None]).clip(-6, 6).astype(np.float32)
            xt = torch.from_numpy(x)[None].to(self.device)
            p = torch.sigmoid(m(xt, land))[0].cpu().numpy()
            out.append(p)
        return np.mean(out, axis=0).astype(np.float32)

    def predict_zone(
        self, x_patch: np.ndarray, gx_seq: np.ndarray
    ) -> dict[str, np.ndarray]:
        """Run pgbm + grid + calibration + pgbm+grid zone combination."""
        pg_raw = self.predict_pgbm(x_patch)
        gr_raw = self.predict_grid(gx_seq)
        pg_cal = self.calibrate("pgbm", pg_raw)
        gr_cal = self.calibrate("grid", gr_raw)
        mix_raw = 0.5 * (pg_cal + gr_cal)
        zone_cal = self.calibrate("pgbm+grid", mix_raw)
        return {
            "zone_p": zone_cal,
            "zone_mix_raw": mix_raw,
            "pgbm_raw": pg_raw,
            "pgbm_cal": pg_cal,
            "grid_raw": gr_raw,
            "grid_cal": gr_cal,
        }

    @torch.no_grad()
    def predict_cnn_core(self, xd_seq: np.ndarray, xs_frame: np.ndarray) -> np.ndarray:
        """
        Run 5-member CNN ensemble on [T_SEQ, CD, H, W] and [CS, H, W] using
        32-aligned overlapping spatial tiles so peak CPU RAM stays <150 MB.
        Returns raw pixel probabilities [H, W] float32.
        """
        pad_h = self.HP - self.H
        pad_w = self.WP - self.W
        xd_pad = np.pad(
            xd_seq.astype(np.float32),
            ((0, 0), (0, 0), (0, pad_h), (0, pad_w)),
        )
        xs_pad = np.pad(
            xs_frame.astype(np.float32),
            ((0, 0), (0, pad_h), (0, pad_w)),
        )

        stride = 256
        margin = 32
        y_splits = list(range(0, self.H, stride))
        x_splits = list(range(0, self.W, stride))

        models = self.cnn_models
        acc = np.zeros((self.H, self.W), dtype=np.float32)

        for cy0 in y_splits:
            cy1 = min(cy0 + stride, self.H)
            ty0 = max(0, cy0 - margin)
            ty1 = self.HP if cy1 == self.H else min(self.HP, cy1 + margin)
            for cx0 in x_splits:
                cx1 = min(cx0 + stride, self.W)
                tx0 = max(0, cx0 - margin)
                tx1 = self.WP if cx1 == self.W else min(self.WP, cx1 + margin)

                xt = torch.from_numpy(
                    np.ascontiguousarray(xd_pad[:, :, ty0:ty1, tx0:tx1])
                )[None].to(self.device)
                st = torch.from_numpy(
                    np.ascontiguousarray(xs_pad[:, ty0:ty1, tx0:tx1])
                )[None].to(self.device)

                tile_acc = np.zeros((cy1 - cy0, cx1 - cx0), dtype=np.float32)
                oy0, oy1 = cy0 - ty0, cy1 - ty0
                ox0, ox1 = cx0 - tx0, cx1 - tx0
                for m in models:
                    lo = m(xt, st)
                    prob = torch.sigmoid(lo.float())[0, oy0:oy1, ox0:ox1].cpu().numpy()
                    tile_acc += prob
                acc[cy0:cy1, cx0:cx1] = tile_acc / len(models)

        return acc

    def level_of(self, p: float) -> str:
        if p < self.waspada_min:
            return "rendah"
        if p < self.siaga_min:
            return "waspada"
        if p < self.awas_min:
            return "siaga"
        return "awas"
