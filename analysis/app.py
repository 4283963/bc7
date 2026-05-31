import math
import time
import threading
import logging
from collections import defaultdict, deque

import numpy as np
from flask import Flask, request, jsonify
from flask_cors import CORS

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    handlers=[logging.StreamHandler()]
)
logger = logging.getLogger("analysis")

app = Flask(__name__)
CORS(app)

WINDOW_SECONDS = 300
CONDUCTIVITY_THRESHOLD = 800
SLOPE_THRESHOLD = 5.0
ALERT_COOLDOWN_SECONDS = 30
EXTREME_OVER_THRESHOLD_SECONDS = 900
EXTREME_SLOPE_THRESHOLD = 0.4
EXTREME_COOLDOWN_SECONDS = 120
MIN_CONDUCTIVITY = 0
MAX_CONDUCTIVITY = 10000

windows: dict[str, deque] = defaultdict(lambda: deque(maxlen=4000))
last_alert_time: dict[str, float] = defaultdict(float)
last_extreme_time: dict[str, float] = defaultdict(float)
extreme_windows: dict[str, deque] = defaultdict(lambda: deque(maxlen=4000))
lock = threading.Lock()


def is_valid_number(val):
    if val is None:
        return False
    try:
        f = float(val)
        return not (math.isnan(f) or math.isinf(f))
    except (TypeError, ValueError):
        return False


def prune(q: deque, now: float, window: float):
    while q and now - q[0][0] > window:
        q.popleft()


def calc_slope_from_queue(q: deque) -> float:
    if len(q) < 2:
        return 0.0
    try:
        ts = np.array([p[0] for p in q], dtype=np.float64)
        vals = np.array([p[1] for p in q], dtype=np.float64)
        if np.any(np.isnan(ts)) or np.any(np.isnan(vals)):
            q.clear()
            return 0.0
        ts_norm = ts - ts[0]
        if ts_norm[-1] <= 0:
            return 0.0
        coeffs = np.polyfit(ts_norm, vals, 1)
        slope = float(coeffs[0])
        if math.isnan(slope) or math.isinf(slope):
            return 0.0
        return slope
    except np.linalg.LinAlgError as e:
        logger.warning(f"polyfit 线性代数错误: {e}")
        q.clear()
        return 0.0
    except Exception as e:
        logger.error(f"calc_slope 异常: {type(e).__name__}: {e}")
        return 0.0


def check_urgent_alert(outlet_id: str, conductivity: float, slope: float):
    try:
        now = time.time()
        if conductivity <= CONDUCTIVITY_THRESHOLD:
            return None
        if slope <= SLOPE_THRESHOLD:
            return None
        if now - last_alert_time.get(outlet_id, 0) < ALERT_COOLDOWN_SECONDS:
            return None
        last_alert_time[outlet_id] = now
        cond_str = f"{conductivity:.1f}" if is_valid_number(conductivity) else "N/A"
        slope_str = f"{slope:.2f}" if is_valid_number(slope) else "N/A"
        return {
            "outlet_id": outlet_id,
            "level": "urgent",
            "message": (
                f"排污口 {outlet_id} 电导率 {cond_str} μS/cm 超标，"
                f"爬升速率 {slope_str} μS/cm/s，疑似偷排高浓度废水！"
            ),
            "conductivity": conductivity,
            "slope": slope,
            "timestamp": int(now * 1000),
        }
    except Exception as e:
        logger.error(f"[{outlet_id}] check_urgent_alert 异常: {type(e).__name__}: {e}")
        return None


def check_extreme_alert(outlet_id: str, conductivity: float):
    try:
        now = time.time()
        ew = extreme_windows[outlet_id]
        prune(ew, now, EXTREME_OVER_THRESHOLD_SECONDS)

        if conductivity <= CONDUCTIVITY_THRESHOLD:
            if ew:
                ew.clear()
            return None

        has_sustained_spike = False
        if len(ew) >= 60:
            over_duration = ew[-1][0] - ew[0][0]
            if over_duration >= (EXTREME_OVER_THRESHOLD_SECONDS - 30):
                slopes = []
                step = max(1, len(ew) // 30)
                for i in range(0, len(ew) - step, step):
                    seg = list(ew)[i:i + step + 1]
                    if len(seg) >= 2:
                        seg_ts = np.array([p[0] for p in seg])
                        seg_vals = np.array([p[1] for p in seg])
                        seg_norm = seg_ts - seg_ts[0]
                        if seg_norm[-1] > 0:
                            c = np.polyfit(seg_norm, seg_vals, 1)
                            slopes.append(float(c[0]))

                positive_slopes = sum(1 for s in slopes if s > EXTREME_SLOPE_THRESHOLD)
                if len(slopes) > 0 and positive_slopes / len(slopes) >= 0.7:
                    has_sustained_spike = True

        if not has_sustained_spike:
            return None

        if now - last_extreme_time.get(outlet_id, 0) < EXTREME_COOLDOWN_SECONDS:
            return None

        last_extreme_time[outlet_id] = now
        overall_slope = calc_slope_from_queue(ew)
        peak = max(p[1] for p in ew) if ew else conductivity

        cond_str = f"{conductivity:.1f}" if is_valid_number(conductivity) else "N/A"
        slope_str = f"{overall_slope:.2f}" if is_valid_number(overall_slope) else "N/A"
        peak_str = f"{peak:.1f}" if is_valid_number(peak) else "N/A"
        minutes = int(EXTREME_OVER_THRESHOLD_SECONDS / 60)

        return {
            "outlet_id": outlet_id,
            "level": "extreme",
            "message": (
                f"🚨 极度危险 🚨 排污口 {outlet_id} 电导率连续 {minutes} 分钟超标且持续飙升！"
                f"当前 {cond_str} μS/cm，峰值 {peak_str} μS/cm，"
                f"整体爬升速率 {slope_str} μS/cm/s。已触发自动通知！"
            ),
            "conductivity": conductivity,
            "peak_conductivity": peak,
            "slope": overall_slope,
            "sustained_seconds": int(ew[-1][0] - ew[0][0]) if len(ew) >= 2 else 0,
            "timestamp": int(now * 1000),
            "notify": True,
        }
    except Exception as e:
        logger.error(f"[{outlet_id}] check_extreme_alert 异常: {type(e).__name__}: {e}")
        return None


@app.route("/api/analyze", methods=["POST"])
def analyze():
    try:
        raw_data = request.get_json(force=True, silent=True)
        if raw_data is None or not isinstance(raw_data, dict):
            logger.warning(f"收到无效 JSON 或空对象: {raw_data!r}")
            return jsonify({"error": "无效 JSON", "slope": 0.0, "alert": None, "extreme_alert": None}), 200
    except Exception as e:
        logger.warning(f"JSON 解析失败: {type(e).__name__}: {e}")
        return jsonify({"error": "JSON 解析失败", "slope": 0.0, "alert": None, "extreme_alert": None}), 200

    try:
        outlet_id = raw_data.get("outlet_id")
        conductivity_raw = raw_data.get("conductivity")
        ts_ms = raw_data.get("timestamp")

        if not outlet_id or not isinstance(outlet_id, str) or len(outlet_id.strip()) == 0:
            logger.warning(f"无效 outlet_id: {outlet_id!r}")
            return jsonify({"error": "无效 outlet_id", "slope": 0.0, "alert": None, "extreme_alert": None}), 200

        if not is_valid_number(conductivity_raw):
            logger.warning(f"[{outlet_id}] 无效 conductivity: {conductivity_raw!r}")
            return jsonify({"error": "无效 conductivity", "slope": 0.0, "alert": None, "extreme_alert": None}), 200

        conductivity = float(conductivity_raw)

        if conductivity < MIN_CONDUCTIVITY or conductivity > MAX_CONDUCTIVITY:
            logger.warning(f"[{outlet_id}] 电导率超出合理范围: {conductivity}")
            return jsonify({"error": "超出合理范围", "slope": 0.0, "alert": None, "extreme_alert": None}), 200

        if is_valid_number(ts_ms):
            ts_s = float(ts_ms) / 1000.0
        else:
            ts_s = time.time()

        with lock:
            windows[outlet_id].append((ts_s, conductivity))
            prune(windows[outlet_id], ts_s, WINDOW_SECONDS)
            slope = calc_slope_from_queue(windows[outlet_id])
            alert = check_urgent_alert(outlet_id, conductivity, slope)

            extreme_windows[outlet_id].append((ts_s, conductivity))
            extreme_alert = check_extreme_alert(outlet_id, conductivity)

        return jsonify({
            "slope": round(slope, 4) if is_valid_number(slope) else 0.0,
            "alert": alert,
            "extreme_alert": extreme_alert,
        })

    except Exception as e:
        logger.error(f"处理请求时未捕获异常: {type(e).__name__}: {e}", exc_info=True)
        return jsonify({"error": "内部错误", "slope": 0.0, "alert": None, "extreme_alert": None}), 200


@app.route("/api/status", methods=["GET"])
def status():
    info = {}
    try:
        with lock:
            for oid in list(set(list(windows.keys()) + list(extreme_windows.keys()))):
                try:
                    slope = calc_slope_from_queue(windows.get(oid, deque()))
                    ew = extreme_windows.get(oid, deque())
                    info[oid] = {
                        "points": len(windows.get(oid, deque())),
                        "slope": round(slope, 4) if is_valid_number(slope) else 0.0,
                        "extreme_window_points": len(ew),
                        "extreme_over_duration": int(ew[-1][0] - ew[0][0]) if len(ew) >= 2 else 0,
                    }
                except Exception:
                    info[oid] = {"points": 0, "slope": 0.0}
    except Exception as e:
        logger.error(f"status 异常: {e}")
    return jsonify({
        "service": "analysis",
        "threshold_conductivity": CONDUCTIVITY_THRESHOLD,
        "threshold_slope": SLOPE_THRESHOLD,
        "extreme_over_seconds": EXTREME_OVER_THRESHOLD_SECONDS,
        "outlets": info
    })


@app.route("/api/health", methods=["GET"])
def health():
    return jsonify({"ok": True, "timestamp": int(time.time() * 1000)})


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5001, debug=False, threaded=True)
