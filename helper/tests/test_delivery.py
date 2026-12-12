import http.client
import shutil
import threading
import time
import uuid
from pathlib import Path

import pytest

from video_downloader import delivery, store
from video_downloader.media import MediaError, clear_windows_origin, probe
from video_downloader.models import Start
from video_downloader.native import handle
from video_downloader.worker import run_job


def ready_file(app, data=b"verified test payload"):
    job, _ = store.create(str(uuid.uuid4()), "Video")
    source = app / "input.mp4"
    source.write_bytes(data)
    name = f"Video 2026-10-30 12-00-00 {job[:6]}.mp4"
    delivery.stage(job, source, name)
    return job, name


def test_transfer_is_private_range_capable_and_rejects_untrusted_requests(isolated_app):
    job, _ = ready_file(isolated_app)
    with delivery.TransferServer(job, "test-token") as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        def request(path=None, method="GET", headers=None):
            conn = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=2)
            conn.request(method, path or server.route, headers=headers or {})
            response = conn.getresponse()
            status, data, headers = response.status, response.read(), dict(response.getheaders())
            conn.close()
            return status, data, headers
        try:
            assert request("/video/wrong/anything.mp4")[0] == 404
            assert request(headers={"Host": "evil.example"})[0] == 403
            assert request(headers={"Origin": "https://evil.example"})[0] == 403
            assert request(method="POST")[0] == 405
            assert request(headers={"Range": "bytes=0-2,8-9"})[0] == 416
            assert request(headers={"Range": "bytes=99999-"})[0] == 416
            status, data, headers = request(headers={"Range": "bytes=0-7"})
            assert status == 206 and data == b"verified"
            assert headers["Content-Range"] == "bytes 0-7/21"
            assert headers["Cache-Control"] == "no-store"
            assert "Access-Control-Allow-Origin" not in headers
            assert request(headers={"Range": "bytes=-7"})[1] == b"payload"
            assert request()[1] == b"verified test payload"
            server.deadline = 0
            assert request()[0] == 410
        finally:
            server.shutdown()
            thread.join()


def test_failed_saves_release_slots_and_keep_prepared_files(isolated_app):
    jobs = [ready_file(isolated_app)[0] for _ in range(3)]
    with pytest.raises(ValueError, match="queue_full"):
        store.create(str(uuid.uuid4()), "Fourth video")
    for job in jobs:
        assert handle({"id": "pause", "type": "pause-save", "jobId": job}) == {}
        assert store.get(job)["detail"] == "chrome_save_failed"
        assert delivery.has_prepared(job)
    assert not store.busy()
    for _ in range(51):
        finished, _ = store.create(str(uuid.uuid4()), "Completed video")
        store.update(finished, state="done")
    assert {job["id"] for job in store.list_jobs()[:3]} == set(jobs)
    assert handle({"id": "clear", "type": "clear"}) == {}
    assert store.get(finished) is None
    assert all(store.get(job) and delivery.has_prepared(job) for job in jobs)
    assert store.create(str(uuid.uuid4()), "Fourth video")[1]
    store.update(jobs[0], state="finalizing")
    handle({"id": "late", "type": "pause-save", "jobId": jobs[0]})
    assert store.get(jobs[0])["state"] == "finalizing"


def test_finish_verifies_exact_bytes_and_accepts_chromes_collision_suffix(isolated_app, tmp_path):
    job, name = ready_file(isolated_app)
    destination = tmp_path / "Chrome Downloads" / (Path(name).stem + " (1).mp4")
    destination.parent.mkdir()
    shutil.copyfile(delivery.directory(job) / "clean.mp4", destination)
    delivery.finish(job, str(destination))
    assert store.get(job)["state"] == "done"
    assert delivery.final_file(job) == destination
    assert not (delivery.directory(job) / "clean.mp4").exists()
    assert handle({"id": "retry", "type": "finish", "jobId": job, "path": str(destination)}) == {}


@pytest.mark.parametrize("change", ["bytes", "name", "symlink"])
def test_unrelated_or_modified_files_are_never_marked_verified(isolated_app, tmp_path, change):
    job, name = ready_file(isolated_app)
    destination = tmp_path / name
    shutil.copyfile(delivery.directory(job) / "clean.mp4", destination)
    if change == "bytes": destination.write_bytes(b"x" * destination.stat().st_size)
    if change == "name": destination = destination.rename(tmp_path / "unrelated.mp4")
    if change == "symlink":
        backing = destination.rename(tmp_path / "backing.mp4")
        destination.symlink_to(backing)
    original = destination.read_bytes()
    delivery.finish(job, str(destination))
    assert store.get(job)["state"] == "error"
    assert (delivery.directory(job) / "clean.mp4").exists()
    assert destination.read_bytes() == original


def test_cancel_waiting_for_chrome_removes_only_the_private_copy(isolated_app):
    job, _ = ready_file(isolated_app)
    handle({"id": "cancel", "type": "cancel", "jobId": job})
    assert store.get(job)["state"] == "cancelled"
    assert not delivery.directory(job).exists()


def test_real_stream_is_private_until_chrome_finishes_and_keeps_highest_quality(isolated_app, media_server, tmp_path):
    payload = Start(id="test", type="start", requestId=str(uuid.uuid4()), title="Video", browserDownload=True,
                    sources=[{"url": media_server + "/master.m3u8", "kind": "manifest"}])
    job, _ = store.create(payload.requestId, payload.title)
    run_job(payload, job)
    row = store.get(job)
    assert row["state"] == "ready"
    assert not list((tmp_path / "downloads").glob("*.mp4"))
    staged = delivery.directory(job) / "clean.mp4"
    assert probe(staged)["streams"][0]["width"] == 320
    destination = tmp_path / row["filename"]
    shutil.copyfile(staged, destination)
    delivery.finish(job, str(destination))
    assert store.get(job)["state"] == "done"
    assert not probe(destination)["chapters"]


def test_windows_zone_urls_are_removed_without_removing_security_marking(tmp_path):
    path = tmp_path / "video.mp4"
    zone = Path(str(path) + ":Zone.Identifier")
    zone.write_bytes(b"[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=http://private-source/\r\nReferrerUrl=https://private-page/\r\n")
    clear_windows_origin(path)
    assert zone.read_bytes() == b"[ZoneTransfer]\r\nZoneId=3\r\n"


@pytest.mark.parametrize("receipt_present", [True, False])
def test_interrupted_final_check_can_resume_from_the_verified_private_copy(isolated_app, receipt_present):
    job, _ = ready_file(isolated_app)
    store.update(job, state="finalizing")
    with store.connection() as connection:
        connection.execute("UPDATE jobs SET updated=? WHERE id=?", (time.time() - 100, job))
    if not receipt_present: (delivery.directory(job) / "receipt.json").unlink()
    jobs = handle({"id": "recover", "type": "jobs"})["jobs"]
    assert jobs[0]["state"] == ("ready" if receipt_present else "error")
    assert (store.get(job)["error"] is None) == receipt_present
    assert (delivery.directory(job) / "clean.mp4").exists()


@pytest.mark.parametrize('audio', [False, True])
def test_real_transfer_subprocess_starts_and_serves_verified_bytes(isolated_app, monkeypatch, audio):
    import subprocess
    import urllib.request
    job, name = ready_file(isolated_app)
    if audio:
        old = delivery.prepared_file(job)
        old.rename(old.with_suffix('.mp3'))
        info = delivery.receipt(job)
        info.update(filename=name.replace('Video ', 'Audio ').replace('.mp4', '.mp3'), prepared_name='clean.mp3', mime='audio/mpeg')
        delivery.write_receipt(job, info)
    processes = []
    original = delivery.spawn
    def tracked(*args, **kwargs):
        process = original(*args, stderr=subprocess.PIPE, **kwargs)
        processes.append(process)
        return process
    monkeypatch.setattr(delivery, 'spawn', tracked)
    try:
        value = delivery.prepare(job)
        with urllib.request.urlopen(value['url'], timeout=5) as response:
            assert response.read() == b'verified test payload'
            assert response.headers['Content-Type'] == ('audio/mpeg' if audio else 'video/mp4')
        assert store.get(job)['state'] == 'ready'
    finally:
        for process in processes:
            process.terminate()
            process.wait(timeout=5)
            diagnostic = process.stderr.read(16384).decode(errors='replace')
            if diagnostic: print('Transfer subprocess:', diagnostic)


def test_loopback_transfer_never_depends_on_reverse_dns(isolated_app, monkeypatch):
    import socket
    job, _ = ready_file(isolated_app)
    def unavailable(*_): raise AssertionError('Loopback transfer performed a DNS lookup')
    monkeypatch.setattr(socket, 'getfqdn', unavailable)
    with delivery.TransferServer(job, 'test-token') as server:
        assert server.server_name == '127.0.0.1'
        assert server.server_port > 0


def test_replaced_and_paused_transfer_servers_exit_without_losing_copy(isolated_app, monkeypatch):
    job, _ = ready_file(isolated_app)
    processes = []
    spawn = delivery.spawn
    def observe(*args, **kwargs):
        process = spawn(*args, **kwargs)
        processes.append(process)
        return process
    monkeypatch.setattr(delivery, "spawn", observe)
    try:
        delivery.prepare(job)
        delivery.prepare(job)
        assert processes[0].wait(timeout=4) == 0
        assert processes[1].poll() is None
        store.pause_save(job)
        assert processes[1].wait(timeout=4) == 0
        assert delivery.prepared_file(job).read_bytes() == b"verified test payload"
    finally:
        for process in processes:
            if process.poll() is None: process.terminate()
            process.wait(timeout=5)


def test_cancel_during_checksum_does_not_leave_a_ready_job(isolated_app, monkeypatch):
    from video_downloader.worker import save
    from video_downloader.media import Cancelled
    request = Start(id="start", type="start", requestId=str(uuid.uuid4()), browserDownload=True,
                    sources=[{"url": "https://example.org/clip.mp4", "kind": "file"}])
    job, _ = store.create(request.requestId, "Video")
    store.update(job, state="verifying")
    source = isolated_app / "test.mp4"
    source.write_bytes(b"file")
    digest = delivery.digest
    def cancel_during_digest(path):
        handle({"id": "cancel", "type": "cancel", "jobId": job})
        return digest(path)
    monkeypatch.setattr(delivery, "digest", cancel_during_digest)
    with pytest.raises(Cancelled):
        save(request, job, source, "Video.mp4", "video", "video/mp4", lambda: False)
    assert store.get(job)["state"] != "ready"
    assert not delivery.has_prepared(job)


@pytest.mark.parametrize("bad", ["[]", "null", "{}", '{"prepared_name":42}', "not json"])
def test_broken_receipt_does_not_block_other_jobs(isolated_app, bad, monkeypatch):
    job, _ = ready_file(isolated_app)
    other, _ = ready_file(isolated_app)
    (delivery.directory(job) / "receipt.json").write_text(bad)
    monkeypatch.setattr(delivery, "_last_prune", 0)
    jobs = {row["id"]: row for row in handle({"id": "jobs", "type": "jobs"})["jobs"]}
    assert jobs[job]["detail"] == "save_incomplete"
    assert jobs[other]["state"] == "ready"
    assert (delivery.directory(job) / "clean.mp4").exists()


def test_lost_staged_file_releases_slot(isolated_app):
    job, _ = ready_file(isolated_app)
    delivery.prepared_file(job).unlink()
    row = handle({"id": "jobs", "type": "jobs"})["jobs"][0]
    assert row["state"] == "error" and row["detail"] == "save_incomplete"
    assert not store.busy()


def test_cleanup_failure_after_verified_save_cannot_undo_success(isolated_app, tmp_path, monkeypatch):
    job, name = ready_file(isolated_app)
    staged = delivery.prepared_file(job)
    destination = tmp_path / name
    shutil.copyfile(staged, destination)
    unlink = Path.unlink
    def busy_file(self, *args, **kwargs):
        if self == staged: raise PermissionError("File still in use")
        return unlink(self, *args, **kwargs)
    monkeypatch.setattr(Path, "unlink", busy_file)
    delivery.finish(job, str(destination))
    assert store.get(job)["state"] == "done"
    assert delivery.final_file(job) == destination


def test_finalization_and_cancel_are_mutually_exclusive(isolated_app, tmp_path, monkeypatch):
    job, name = ready_file(isolated_app)
    destination = tmp_path / name
    shutil.copyfile(delivery.prepared_file(job), destination)
    validate = delivery.validate_destination
    launches = []
    def cancel_after_validation(*args):
        path = validate(*args)
        handle({"id": "cancel", "type": "cancel", "jobId": job})
        return path
    monkeypatch.setattr(delivery, "validate_destination", cancel_after_validation)
    monkeypatch.setattr(delivery, "spawn", lambda *args: launches.append(args))
    with pytest.raises(MediaError):
        delivery.start_finish(job, str(destination))
    assert not launches
    assert store.get(job)["state"] == "cancelled"
    assert destination.read_bytes() == b"verified test payload"


@pytest.mark.parametrize("state", ["downloading", "resolving", "finalizing"])
def test_sleep_does_not_interrupt_a_live_worker_but_a_crash_does(isolated_app, state):
    job, _ = store.create(str(uuid.uuid4()), "Video")
    with store.worker_lease(job, finishing=state == "finalizing"):
        store.update(job, state=state)
        with store.connection() as connection:
            connection.execute("UPDATE jobs SET updated=? WHERE id=?", (time.time() - 3600, job))
        other, _ = store.create(str(uuid.uuid4()), "Video")
        assert store.busy()
        assert store.get(job)["state"] == state
        store.update(other, state="cancelled")
    assert not store.busy()
    assert store.get(job)["state"] == "interrupted"
