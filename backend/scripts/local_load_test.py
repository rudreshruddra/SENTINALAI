"""Local 100-VU / 60-second baseline load runner outputting k6-compatible summary.json."""
import asyncio
import json
import sys
import time
from pathlib import Path
import httpx

TARGET = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8001").rstrip("/")
VUS = 100
DURATION_SECONDS = 60


async def worker(client: httpx.AsyncClient, stop_at: float, latencies: list[float], counters: dict):
    urls = (f"{TARGET}/health", f"{TARGET}/api/v1/public/status")
    idx = 0
    while time.perf_counter() < stop_at:
        url = urls[idx % 2]
        idx += 1
        t0 = time.perf_counter()
        try:
            resp = await client.get(url)
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            latencies.append(elapsed_ms)
            counters["total"] += 1
            if resp.status_code == 200:
                counters["passed"] += 1
            else:
                counters["failed"] += 1
        except Exception:
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            latencies.append(elapsed_ms)
            counters["total"] += 1
            counters["failed"] += 1
        await asyncio.sleep(0.2)


async def main():
    latencies: list[float] = []
    counters = {"total": 0, "passed": 0, "failed": 0}
    limits = httpx.Limits(max_connections=150, max_keepalive_connections=100)
    t_start = time.perf_counter()
    stop_at = t_start + DURATION_SECONDS
    async with httpx.AsyncClient(timeout=10.0, limits=limits, trust_env=False) as client:
        await asyncio.gather(*(worker(client, stop_at, latencies, counters) for _ in range(VUS)))
    elapsed = time.perf_counter() - t_start
    latencies.sort()
    n = len(latencies)
    p95 = latencies[min(n - 1, int(n * 0.95))] if n else 0.0
    summary = {
        "metrics": {
            "http_reqs": {"values": {"count": counters["total"], "rate": counters["total"] / max(0.001, elapsed)}},
            "http_req_duration": {
                "values": {
                    "avg": sum(latencies) / n if n else 0.0,
                    "min": latencies[0] if n else 0.0,
                    "max": latencies[-1] if n else 0.0,
                    "p(95)": p95,
                }
            },
            "http_req_failed": {"values": {"rate": counters["failed"] / max(1, counters["total"])}},
            "checks": {"values": {"rate": counters["passed"] / max(1, counters["total"])}},
        }
    }
    out = Path(__file__).resolve().parent.parent / "summary.json"
    out.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(f"Wrote {out} ({counters['total']} requests in {elapsed:.1f}s)")


if __name__ == "__main__":
    asyncio.run(main())
