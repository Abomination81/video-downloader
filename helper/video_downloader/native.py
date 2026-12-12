"""Length-framed stdio broker. Downloads live in independent local workers."""
import json
import os
import struct
import subprocess
import sys
from pathlib import Path

from pydantic import ValidationError

from . import __version__, delivery, store
from .media import MediaError
from .config import EXTENSION_ID, app_dir, binary, downloaded_file, output_dir, private_dir
from .models import CleanImage, Inspect, RequestAdapter, Start
from .bootstrap import locked, recover

MAX_MESSAGE = 1024 * 1024


class PublicError(Exception):
    def __init__(self, code, message):
        self.code, self.message = code, message


def read_exact(stream, size):
    parts = bytearray()
    while len(parts) < size:
        part = stream.read(size - len(parts))
        if not part:
            if parts:
                raise EOFError("Truncated native message")
            return None
        parts.extend(part)
    return bytes(parts)


def read_message(stream):
    header = read_exact(stream, 4)
    if header is None:
        return None
    size = struct.unpack("=I", header)[0]
    if not 0 < size <= MAX_MESSAGE:
        raise ValueError("Invalid native message length")
    payload = read_exact(stream, size)
    if payload is None:
        raise EOFError("Missing native payload")
    return json.loads(payload)


def write_message(stream, message):
    data = json.dumps(message, ensure_ascii=False, allow_nan=False).encode("utf-8")
    if len(data) > MAX_MESSAGE:
        raise ValueError("Native response too large")
    stream.write(struct.pack("=I", len(data)) + data)
    stream.flush()


def launch(request: Start | CleanImage | Inspect):
    missing = []
    for name in ("ffmpeg", "ffprobe", "deno", "exiftool"):
        try:
            binary(name)
        except FileNotFoundError:
            missing.append(name)
    if missing:
        raise PublicError("dependencies_missing", "Run the installer again to finish setting up the helper.")
    try:
        title = "Format inspection" if request.type == "inspect" else ("Image: " + Path(request.path).name)[:300] if request.type == "clean-image" else request.title
        job_id, created = store.create(request.requestId, title, "probe" if request.type == "inspect" else "cleanup" if request.type == "clean-image" else "download")
    except ValueError as error:
        message = {"inspect": "Two format checks are already running.", "clean-image": "Two image cleanups are already running."}.get(request.type, "Three downloads are already running.") + " Wait for one to finish."
        raise PublicError("queue_full", message) from error
    if created:
        flags = subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.DETACHED_PROCESS if os.name == "nt" else 0
        try:
            process = subprocess.Popen(
                [sys.executable, "-m", "video_downloader.formats" if request.type == "inspect" else "video_downloader.worker", job_id],
                stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                start_new_session=os.name != "nt", creationflags=flags,
            )
            # Credentials only cross this private anonymous pipe. They are never saved.
            process.stdin.write(request.model_dump_json().encode())
            process.stdin.close()
        except Exception as error:
            store.update(job_id, state="error", error="The download worker could not start.")
            raise PublicError("worker_failed", "The download worker could not start. Run the installer again.") from error
    return {"jobId": job_id}


def handle(raw):
    request = RequestAdapter.validate_python(raw)
    if request.type == "ping":
        deps = {}
        for name in ("ffmpeg", "ffprobe", "deno", "exiftool"):
            try:
                binary(name)
                deps[name] = True
            except FileNotFoundError:
                deps[name] = False
        import yt_dlp.version
        return {"version": __version__, "engine": yt_dlp.version.__version__, "dependencies": deps, "ready": all(deps.values()), "downloadDir": str(output_dir()), "extensionDir": str(app_dir() / "extension")}
    if request.type in ("start", "clean-image", "inspect"):
        with locked(app_dir()):
            recover(app_dir())
            return launch(request)
    if request.type == "formats":
        from .formats import status
        return status(request.probeId)
    if request.type in ("updates", "update-status"):
        from . import updater
        return updater.status() if request.type == "update-status" else updater.start(request.enabled, request.force, request.chromeVersion)
    if request.type == "jobs":
        delivery.prune()
        jobs = store.list_jobs()
        for job in jobs:
            state = job["state"]
            retryable = state == "error" and job["detail"] in store.SAVE_ERRORS
            interrupted = state == "interrupted" and delivery.has_prepared(job["id"])
            if state != "ready" and not retryable and not interrupted: continue
            try:
                info = delivery.check_prepared(job["id"])
                if not interrupted: continue
                changes = dict(state="ready", error=None, filename=info["filename"], detail=info.get("detail"))
            except (MediaError, OSError):
                changes = dict(state="error", error="The prepared file is missing or incomplete. Start this download again.", detail="save_incomplete")
            if store.transition(job["id"], (state,), unless_cancelled=True, **changes):
                job.update(changes)
        return {"jobs": jobs}
    if request.type == "clear":
        for job_id in store.clear():
            delivery.discard(job_id)
        return {}
    job = store.get(request.jobId)
    if not job:
        raise PublicError("job_missing", "This download is no longer in the history.")
    if request.type == "pause-save":
        store.pause_save(request.jobId)
        return {}
    if request.type == "prepare": return delivery.prepare(request.jobId)
    if request.type == "finish": return delivery.start_finish(request.jobId, request.path)
    if request.type == "cancel":
        action = store.cancel(request.jobId)
        if action == "finalizing":
            raise PublicError("already_saved", "Chrome has saved this file. Its final metadata check is finishing.")
        if action == "discard":
            delivery.discard(request.jobId)
        return {}
    if request.type == "reveal":
        filename = job["filename"]
        if job["state"] != "done" or not filename or Path(filename).name != filename:
            raise PublicError("file_not_ready", "This file is not ready yet.")
        path = delivery.final_file(request.jobId) or downloaded_file(filename)
        if path is None:
            raise PublicError("file_missing", "The downloaded file has been moved or deleted.")
        if sys.platform == "darwin":
            subprocess.Popen(["open", "-R", str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        elif os.name == "nt":
            subprocess.Popen(["explorer.exe", "/select,", str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            subprocess.Popen(["xdg-open", str(path.parent)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return {}


def serve(input_stream, output_stream):
    while True:
        try:
            raw = read_message(input_stream)
        except (ValueError, EOFError, UnicodeError):
            return 1
        if raw is None:
            return 0
        request_id = raw.get("id", "invalid") if isinstance(raw, dict) else "invalid"
        if not isinstance(request_id, str) or len(request_id) > 80:
            request_id = "invalid"
        try:
            result = handle(raw)
            reply = {"id": request_id, "ok": True, "result": result}
        except ValidationError:
            reply = {"id": request_id, "ok": False, "error": {"code": "invalid_request", "message": "The download request was invalid. Reload the extension and try again."}}
        except (PublicError, MediaError) as error:
            reply = {"id": request_id, "ok": False, "error": {"code": error.code, "message": error.message}}
        except Exception:
            # No raw exception, request URL, token, or cookie is logged or returned.
            reply = {"id": request_id, "ok": False, "error": {"code": "internal_error", "message": "The helper encountered a problem. Run the installer again if it persists."}}
        write_message(output_stream, reply)


def main():
    if len(sys.argv) < 2 or sys.argv[1] != f"chrome-extension://{EXTENSION_ID}/":
        raise SystemExit("This helper is started by the Abomination81 Toolkit extension.")
    os.umask(0o077)
    private_dir(app_dir())
    if os.name == "nt":
        import msvcrt
        msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)
        msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)
    raise SystemExit(serve(sys.stdin.buffer, sys.stdout.buffer))


if __name__ == "__main__":
    main()
