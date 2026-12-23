"""IncrementLab pipeline orchestration."""

from __future__ import annotations

import hashlib
import os
import time
import unittest
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

from .config import PROCESSED, RAW, ROOT, load_config


def _sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def download():
    cfg = load_config()["source"]
    RAW.mkdir(parents=True, exist_ok=True)
    dest = RAW / cfg["file"]
    if dest.exists() and dest.stat().st_size == cfg["bytes"] and _sha256(dest) == cfg["sha256"]:
        print("criteo raw already present and SHA256 verified")
        return
    url = f"https://huggingface.co/datasets/{cfg['dataset']}/resolve/{cfg['revision']}/{cfg['file']}"
    size = cfg["bytes"]
    n = 16
    chunk = (size + n - 1) // n
    parts = RAW / "parts"
    parts.mkdir(exist_ok=True)

    def dl(i):
        start, end = i * chunk, min(size - 1, (i + 1) * chunk - 1)
        expect = end - start + 1
        path = parts / f"part_{i:02d}"
        if path.exists() and path.stat().st_size == expect:
            return i, "cached"
        for attempt in range(6):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Range": f"bytes={start}-{end}"})
                with urllib.request.urlopen(req, timeout=240) as r:
                    data = r.read()
                if len(data) != expect:
                    raise IOError(f"short read {len(data)} != {expect}")
                tmp = path.with_suffix(".tmp")
                tmp.write_bytes(data)
                os.replace(tmp, path)
                return i, "ok"
            except Exception as exc:
                last = exc
                time.sleep(2 * (attempt + 1))
        raise RuntimeError(f"chunk {i} failed: {last!r}")

    with ThreadPoolExecutor(max_workers=8) as pool:
        for fut in as_completed([pool.submit(dl, i) for i in range(n)]):
            print("chunk", fut.result(), flush=True)
    h = hashlib.sha256()
    tmp = dest.with_suffix(".assembling")
    with open(tmp, "wb") as out:
        for i in range(n):
            data = (parts / f"part_{i:02d}").read_bytes()
            h.update(data)
            out.write(data)
            (parts / f"part_{i:02d}").unlink()
    try:
        parts.rmdir()
    except OSError:
        pass
    if h.hexdigest() != cfg["sha256"]:
        tmp.unlink(missing_ok=True)
        raise RuntimeError("SHA256 mismatch after download")
    os.replace(tmp, dest)
    print("downloaded", dest, dest.stat().st_size, "sha256 ok")


def build():
    from .prepare import build

    return build()


def models():
    from .uplift import run_uplift

    run_uplift("visit")
    run_uplift("conversion")


def report():
    from .report import build_report_and_site

    return build_report_and_site()


def run_tests():
    suite = unittest.defaultTestLoader.discover(str(ROOT / "tests"), top_level_dir=str(ROOT))
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    if not result.wasSuccessful():
        raise SystemExit(1)
    return result

