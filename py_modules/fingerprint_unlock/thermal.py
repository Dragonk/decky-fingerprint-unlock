"""Mirror of libfprint's software thermal model (fp-device.c)."""

from __future__ import annotations

import math
import time
from typing import Callable

TEMP_COLD_THRESH = 0.26894142136999512075
TEMP_WARM_HOT_THRESH = 1.0 - TEMP_COLD_THRESH
TEMP_HOT_SECONDS = 3 * 60
TEMP_COLD_SECONDS = 9 * 60
THERMAL_MARGIN_S = 5.0
MIN_ARM_S = 10.0
REARM_ARM_S = 20.0


class ThermalModel:
    """Tracks estimated sensor temperature ratio without touching hardware."""

    def __init__(self, clock: Callable[[], float] | None = None) -> None:
        self._clock = clock or time.monotonic
        self._ratio = TEMP_COLD_THRESH
        self._t = self._clock()
        self._active = False

    def temp_at(self, now: float | None = None) -> float:
        now_t = self._clock() if now is None else now
        dt = max(0.0, now_t - self._t)
        if self._active:
            alpha = math.exp(-dt / TEMP_HOT_SECONDS)
            return alpha * self._ratio + 1.0 - alpha
        alpha = math.exp(-dt / TEMP_COLD_SECONDS)
        return alpha * self._ratio

    def settle(self, now_active: bool) -> None:
        now = self._clock()
        self._ratio = self.temp_at(now)
        self._t = now
        self._active = now_active

    def arm_seconds(self) -> float:
        ratio = self.temp_at()
        if ratio >= TEMP_WARM_HOT_THRESH:
            return 0.0
        return TEMP_HOT_SECONDS * math.log((1.0 - ratio) / TEMP_COLD_THRESH)

    def cool_seconds(self, want_s: float = REARM_ARM_S) -> float:
        target = 1.0 - TEMP_COLD_THRESH * math.exp(want_s / TEMP_HOT_SECONDS)
        ratio = self.temp_at()
        if target <= 0.0:
            return float("inf")
        if ratio <= target:
            return 0.0
        return TEMP_COLD_SECONDS * math.log(ratio / target)

    def budget(self) -> dict[str, float | int]:
        arm = self.arm_seconds()
        cool = self.cool_seconds(REARM_ARM_S)
        return {
            "arm_s": round(max(0.0, arm - THERMAL_MARGIN_S), 1),
            "cool_s": math.ceil(cool) if math.isfinite(cool) else 999,
            "ratio": round(self.temp_at(), 4),
        }
