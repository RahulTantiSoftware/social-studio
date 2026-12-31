#!/usr/bin/env python3
"""
Unit & Integration Tests for Enterprise Multi-Worker Chunked Priority GPU Farm:
  1. Strict Priority Ordering: URGENT > HIGH > NORMAL > LOW (QA/Shorts preempt Long chunks!).
  2. Multi-Worker Status Aggregation: 2 parallel workers (L4 + T4) sum VRAM, track capabilities,
     and stay ONLINE when only 1 worker sleeps.
  3. Chunked Shared-Bundle Remotion Batch + 2-Worker Parallel Atomic Claim:
     - 40 Remotion items split into 3 chunks (18, 18, 4) sharing ONE shared_bundles/<id>/bundle.zip!
     - 2 concurrent worker threads race to claim chunks -> 0 duplicate claims, 0 dropped items,
       all 40 MP4s extracted into build/remotion_cache/, shared bundle cleaned up!
"""
from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
import threading
import time
import unittest
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import colab_gpu_client as client  # noqa: E402
import colab_gpu_worker as worker_mod  # noqa: E402


class MultiWorkerChunkingTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="test_colab_pool_"))
        self.queue_dir = self.tmp / "queue"
        self.queue_dir.mkdir(parents=True, exist_ok=True)
        # Force local-queue mode (no live rclone calls during unit tests)
        self._orig_remote = client.DEFAULT_RCLONE_REMOTE
        client.DEFAULT_RCLONE_REMOTE = ""

    def tearDown(self) -> None:
        client.DEFAULT_RCLONE_REMOTE = self._orig_remote
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _make_worker(self, wid: str, gpu_name: str, vram_mb: int) -> worker_mod.ColabGpuQueueWorker:
        w = worker_mod.ColabGpuQueueWorker(
            queue_root=str(self.queue_dir),
            work_root=str(self.tmp / f"work_{wid}"),
            server_base_url="",
            colab_token="",
            idle_stop_minutes=15,
            poll_interval_sec=3,
            worker_id=wid,
        )
        return w

    def test_1_priority_preemption_order(self) -> None:
        w = self._make_worker("l4_prio", "NVIDIA L4", 23034)
        now = time.time()
        for idx, (jid, prio, ts_offset) in enumerate([
            ("job_low", "LOW", 1.0),
            ("job_norm_old", "NORMAL", 2.0),
            ("job_high", "HIGH", 5.0),
            ("job_urgent_qa", "URGENT", 10.0),
            ("job_norm_new", "NORMAL", 12.0),
        ]):
            jd = self.queue_dir / "inbox" / jid
            jd.mkdir(parents=True, exist_ok=True)
            (jd / "job.json").write_text(
                json.dumps({"jobId": jid, "priority": prio, "createdAtEpoch": now + ts_offset}),
                encoding="utf-8",
            )
            (jd / ".ready").write_text("ok\n", encoding="utf-8")

        ordered = [meta["jobId"] for _, _, _, meta in w._list_inbox_jobs()]
        self.assertEqual(
            ordered,
            ["job_urgent_qa", "job_high", "job_norm_old", "job_norm_new", "job_low"],
        )

    def test_2_multi_worker_status_aggregation_and_partial_sleep(self) -> None:
        workers_dir = self.queue_dir / "status" / "workers"
        workers_dir.mkdir(parents=True, exist_ok=True)
        now = time.time()
        (workers_dir / "l4_a.json").write_text(
            json.dumps({
                "workerId": "l4_a",
                "state": "RENDERING",
                "gpuName": "NVIDIA L4",
                "vramTotalMb": 23034,
                "queueDepth": 2,
                "completedJobs": 5,
                "capabilities": ["shared_bundle", "multi_worker", "urgent_priority"],
                "updatedAtEpoch": now,
            }),
            encoding="utf-8",
        )
        (workers_dir / "t4_b.json").write_text(
            json.dumps({
                "workerId": "t4_b",
                "state": "IDLE",
                "gpuName": "Tesla T4",
                "vramTotalMb": 15360,
                "queueDepth": 2,
                "completedJobs": 3,
                "capabilities": ["shared_bundle", "multi_worker", "urgent_priority"],
                "updatedAtEpoch": now,
            }),
            encoding="utf-8",
        )

        st = client.read_colab_status(self.queue_dir)
        self.assertTrue(st["online"])
        self.assertEqual(st["activeWorkers"], 2)
        self.assertEqual(st["totalVramMb"], 38394)
        self.assertEqual(st["completedJobs"], 8)
        self.assertTrue(st["supportsSharedBundle"])
        self.assertEqual(st["state"], "IDLE")  # One worker idle -> pool can accept immediate work!

        # Only t4_b sleeps -> pool MUST stay online with l4_a!
        (workers_dir / "t4_b.json").write_text(
            json.dumps({"workerId": "t4_b", "state": "SLEEPING", "updatedAtEpoch": now}),
            encoding="utf-8",
        )
        st2 = client.read_colab_status(self.queue_dir)
        self.assertTrue(st2["online"])
        self.assertEqual(st2["activeWorkers"], 1)
        self.assertEqual(st2["totalVramMb"], 23034)
        self.assertEqual(st2["state"], "RENDERING")

    def test_3_chunked_shared_bundle_parallel_two_worker_atomic_claim(self) -> None:
        # Publish 2 active workers supporting shared_bundle
        workers_dir = self.queue_dir / "status" / "workers"
        workers_dir.mkdir(parents=True, exist_ok=True)
        now = time.time()
        for wid, gname, vram in [("l4_01", "NVIDIA L4", 23034), ("t4_02", "Tesla T4", 15360)]:
            (workers_dir / f"{wid}.json").write_text(
                json.dumps({
                    "workerId": wid,
                    "state": "IDLE",
                    "gpuName": gname,
                    "vramTotalMb": vram,
                    "queueDepth": 0,
                    "completedJobs": 0,
                    "capabilities": ["shared_bundle", "multi_worker", "urgent_priority"],
                    "updatedAtEpoch": now,
                }),
                encoding="utf-8",
            )

        # Fake pre-built Remotion bundle + 40 pending items -> must split into 3 chunks (18, 18, 4)
        bundle_dir = self.tmp / "fake_bundle"
        bundle_dir.mkdir(parents=True, exist_ok=True)
        (bundle_dir / "index.html").write_text("<html>remotion</html>", encoding="utf-8")
        (bundle_dir / "bundle.js").write_text("console.log('bundle');", encoding="utf-8")
        cache_dir = self.tmp / "remotion_cache"
        items = [{"item_id": f"scene_{i:02d}", "composition_id": f"Scene{i:02d}"} for i in range(40)]

        w1 = self._make_worker("l4_01", "NVIDIA L4", 23034)
        w2 = self._make_worker("t4_02", "Tesla T4", 15360)

        claimed_by: dict[str, list[str]] = {"l4_01": [], "t4_02": []}
        claim_lock = threading.Lock()
        shared_ids_seen: set[str] = set()

        def make_fake_exec(w_inst: worker_mod.ColabGpuQueueWorker):
            def _fake_remotion_batch(job_work: Path, meta: dict, log_file: Path) -> list[Path]:
                # Verify shared bundle actually resolves from shared_bundles/<id>/bundle.zip!
                sid = str(meta.get("sharedBundleId") or "")
                resolved = w_inst._resolve_shared_bundle(sid, expected_bytes=int(meta.get("sharedBundleBytes") or 0))
                self.assertIsNotNone(resolved)
                self.assertTrue((resolved / "index.html").exists())
                with claim_lock:
                    shared_ids_seen.add(sid)
                    claimed_by[w_inst.worker_id].append(str(meta["jobId"]))
                items_list = json.loads((job_work / "project" / "items.json").read_text(encoding="utf-8"))
                # Simulate slight render work so both workers pick up chunks concurrently
                time.sleep(0.35)
                out_zip = job_work / "remotion_cache_out.zip"
                with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_STORED) as zf:
                    for it in items_list:
                        zf.writestr(f"{it['item_id']}.mp4", b"\x00\x00\x00\x18ftypmp42" + (b"X" * 25000))
                return [out_zip]

            return _fake_remotion_batch

        w1._execute_remotion_batch = make_fake_exec(w1)  # type: ignore[method-assign]
        w2._execute_remotion_batch = make_fake_exec(w2)  # type: ignore[method-assign]

        stop_evt = threading.Event()

        def _worker_loop(w_inst: worker_mod.ColabGpuQueueWorker) -> None:
            while not stop_evt.is_set():
                jobs = w_inst._list_inbox_jobs()
                did = False
                for _, _, jd, meta in jobs:
                    if w_inst.process_one_job(jd, meta):
                        did = True
                        break
                if not did:
                    time.sleep(0.1)

        t1 = threading.Thread(target=_worker_loop, args=(w1,), daemon=True)
        t2 = threading.Thread(target=_worker_loop, args=(w2,), daemon=True)
        t1.start()
        t2.start()

        try:
            res = client.submit_remotion_batch(
                bundle_dir=bundle_dir,
                items=items,
                cache_dir=cache_dir,
                chunk_size=18,
                timeout_sec=30,
                queue_dir=self.queue_dir,
            )
        finally:
            stop_evt.set()
            t1.join(timeout=5)
            t2.join(timeout=5)

        self.assertTrue(res["ok"], f"Chunked batch failed: {res}")
        self.assertEqual(res["chunksTotal"], 3)
        self.assertEqual(res["chunksSucceeded"], 3)
        self.assertEqual(res["activeWorkers"], 2)
        self.assertTrue(res["sharedBundleUsed"])
        self.assertEqual(len(shared_ids_seen), 1, "All 3 chunks must share ONE uploaded bundle!")

        # Zero duplicate claims across both workers!
        all_claimed = claimed_by["l4_01"] + claimed_by["t4_02"]
        self.assertEqual(len(all_claimed), 3)
        self.assertEqual(len(set(all_claimed)), 3)

        # Every single one of the 40 MP4s extracted cleanly!
        cached_mp4s = sorted(p.name for p in cache_dir.glob("*.mp4"))
        self.assertEqual(len(cached_mp4s), 40)
        self.assertEqual(cached_mp4s[0], "scene_00.mp4")
        self.assertEqual(cached_mp4s[-1], "scene_39.mp4")

        # Shared bundle cleaned up automatically after completion!
        remaining_shared = list((self.queue_dir / "shared_bundles").glob("*"))
        self.assertEqual(remaining_shared, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
