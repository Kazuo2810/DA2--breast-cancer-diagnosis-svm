"""Measure DA2 Gateway inference latency for its four independent WDBC Model APIs.

Usage:
  python scripts/benchmark_model_apis.py
  python scripts/benchmark_model_apis.py --requests 20

This measures Gateway -> Model API inference latency. It does not measure
authenticated patient-history writes to PostgreSQL.
"""
import argparse
import json
import math
import statistics
import time
import urllib.error
import urllib.request

MODEL_KEYS = ("SVM_LINEAR", "SVM_RBF", "SVM_POLY", "SVM_SIGMOID")


def request_json(url, payload=None, timeout=90):
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    headers = {"Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method="GET" if data is None else "POST")
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            body = response.read().decode("utf-8")
            status = response.status
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {exc.code}: {detail[:300]}") from exc
    elapsed_ms = (time.perf_counter() - started) * 1000
    return json.loads(body), elapsed_ms, status


def percentile(values, p):
    ordered = sorted(values)
    index = max(0, math.ceil((p / 100) * len(ordered)) - 1)
    return ordered[index]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="https://healthcare-wdbc-app.onrender.com")
    parser.add_argument("--requests", type=int, default=10)
    args = parser.parse_args()
    if args.requests < 1 or args.requests > 100:
        parser.error("--requests phải nằm trong khoảng 1..100")

    base = args.base_url.rstrip("/")
    sample, _, _ = request_json(base + "/api/sample")
    print(f"Gateway: {base}")
    print(f"Số lượt/mô hình: {args.requests}")
    print("Đơn vị thời gian: ms")
    print("-" * 72)

    failures = 0
    for key in MODEL_KEYS:
        payload = {**sample, "model_key": key}
        times = []
        for _ in range(args.requests):
            try:
                result, elapsed, _ = request_json(base + "/predict", payload)
                if result.get("model_key") != key:
                    raise RuntimeError("Gateway trả về model_key không khớp")
                times.append(elapsed)
            except Exception as exc:
                failures += 1
                print(f"{key}: ERROR - {exc}")
                break
        if times:
            print(
                f"{key:12} success={len(times)}/{args.requests} "
                f"avg={statistics.mean(times):.1f} "
                f"p50={percentile(times, 50):.1f} "
                f"p95={percentile(times, 95):.1f} "
                f"min={min(times):.1f} max={max(times):.1f}"
            )
    print("-" * 72)
    print(f"Tổng lỗi: {failures}")
    print("Lưu ý: đây là benchmark inference qua Gateway, chưa đo ghi lịch sử PostgreSQL.")


if __name__ == "__main__":
    main()
