"""Local job state; credentials and source URLs never enter this database."""
import os
import sqlite3
import time
import uuid
from contextlib import contextmanager

from .bootstrap import locked
from .config import app_dir, private_dir

ACTIVE = ("queued", "resolving", "downloading", "converting", "cleaning", "verifying", "ready", "finalizing")
TERMINAL = ("done", "error", "cancelled", "interrupted")
SAVE_ERRORS = ("chrome_save_failed", "unverified_transfer", "transfer_failed")
WORKING = tuple(state for state in ACTIVE if state not in ("ready", "finalizing"))
STALE_AFTER = 90


def _lease(job_id, finishing):
    if uuid.UUID(hex=job_id).hex != job_id:
        raise ValueError("Invalid job identifier")
    return app_dir() / "state" / (job_id + (".finish.lock" if finishing else ".worker.lock"))


@contextmanager
def worker_lease(job_id, finishing=False):
    # An OS lock survives sleep and releases automatically on a crashed process.
    path = _lease(job_id, finishing)
    acquired = False
    try:
        with locked(path.parent, path.name):
            acquired = True
            yield
    finally:
        if acquired:
            try: path.unlink(missing_ok=True)
            except OSError: pass


def _recover_stale(con, now):
    cutoff = now - STALE_AFTER
    rows = con.execute("SELECT id,state FROM jobs WHERE state IN ('queued','resolving','downloading','converting','cleaning','verifying','finalizing') AND updated < ?", (cutoff,)).fetchall()
    for row in rows:
        path = _lease(row["id"], row["state"] == "finalizing")
        if path.exists():
            try:
                with locked(path.parent, path.name, timeout=0):
                    pass
                path.unlink(missing_ok=True)
            except OSError:
                continue
        con.execute("""UPDATE jobs SET state='interrupted',
                       error='The download was interrupted. Start it again from the video page.'
                       WHERE id=? AND state=? AND updated < ?""", (row["id"], row["state"], cutoff))


@contextmanager
def connection():
    path = private_dir(app_dir() / "state") / "jobs.sqlite3"
    con = sqlite3.connect(path, timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA busy_timeout=10000")
    con.executescript("""
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE,
      state TEXT NOT NULL, title TEXT NOT NULL, progress REAL NOT NULL DEFAULT 0,
      filename TEXT, error TEXT, detail TEXT, created REAL NOT NULL,
      updated REAL NOT NULL, pid INTEGER, cancel_requested INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS jobs_state_created ON jobs(state, created);
    """)
    if os.name != "nt":
        path.chmod(0o600)
    try:
        yield con
        con.commit()
    finally:
        con.close()


def create(request_id: str, title: str, kind="download") -> tuple[str, bool]:
    now = time.time()
    prefix = "cleanup:" if kind == "cleanup" else "probe:" if kind == "probe" else ""
    key = prefix + request_id
    with connection() as con:
        con.execute("BEGIN IMMEDIATE")
        previous = con.execute("SELECT id FROM jobs WHERE request_id = ?", (key,)).fetchone()
        if previous:
            return previous["id"], False
        _recover_stale(con, now)
        # Cleanup uses its own small pool, so a long video download does not
        # leave a newly saved photograph waiting with private metadata intact.
        lane = "request_id LIKE 'cleanup:%'" if kind == "cleanup" else "request_id LIKE 'probe:%'" if kind == "probe" else "request_id NOT LIKE 'cleanup:%' AND request_id NOT LIKE 'probe:%'"
        active = con.execute("SELECT count(*) FROM jobs WHERE state IN ('queued','resolving','downloading','converting','cleaning','verifying','ready','finalizing') AND " + lane).fetchone()[0]
        if active >= (2 if kind in ("cleanup", "probe") else 3):
            raise ValueError("queue_full")
        job_id = uuid.uuid4().hex
        con.execute("INSERT INTO jobs(id,request_id,state,title,created,updated) VALUES(?,?,'queued',?,?,?)", (job_id, key, title, now, now))
        return job_id, True


def update(job_id: str, **fields):
    return transition(job_id, None, **fields)


def transition(job_id, previous, *, unless_cancelled=False, **fields):
    allowed = {"state", "title", "progress", "filename", "error", "detail", "pid", "cancel_requested"}
    if not fields or not fields.keys() <= allowed:
        raise ValueError("Invalid job update")
    fields["updated"] = time.time()
    # Identifiers are from the fixed internal allowlist; all values are parameters.
    sql = "UPDATE jobs SET " + ", ".join(key + " = ?" for key in fields) + " WHERE id = ?"
    params = [*fields.values(), job_id]
    if previous is not None:
        sql += " AND state IN (" + ",".join("?" for _ in previous) + ")"
        params.extend(previous)
    if unless_cancelled:
        sql += " AND cancel_requested=0"
    with connection() as con:
        return con.execute(sql, params).rowcount == 1


def cancel(job_id):
    # Decide who owns the private copy in the same transaction as the state change.
    with connection() as con:
        con.execute("BEGIN IMMEDIATE")
        row = con.execute("SELECT state,detail FROM jobs WHERE id=?", (job_id,)).fetchone()
        if not row: return None
        state = row["state"]
        if state == "ready" or (state == "error" and row["detail"] in SAVE_ERRORS):
            con.execute("UPDATE jobs SET state='cancelled',error=NULL,updated=? WHERE id=?", (time.time(), job_id))
            return "discard"
        if state in WORKING:
            con.execute("UPDATE jobs SET cancel_requested=1 WHERE id=?", (job_id,))
        return state


def pause_save(job_id: str):
    # A late browser error must never roll back a finalizing or completed job.
    with connection() as con:
        con.execute("""UPDATE jobs SET state='error', detail='chrome_save_failed', pid=NULL,
                       error='Chrome could not save this file. The prepared copy is available to save again.',
                       updated=? WHERE id=? AND state='ready'""", (time.time(), job_id))


def get(job_id: str):
    with connection() as con:
        row = con.execute("SELECT id,state,title,progress,filename,error,detail,created,updated,pid,cancel_requested FROM jobs WHERE id = ?", (job_id,)).fetchone()
        return dict(row) if row else None


def list_jobs():
    now = time.time()
    with connection() as con:
        _recover_stale(con, now)
        con.execute("DELETE FROM jobs WHERE state IN ('done','error','cancelled','interrupted') AND updated < ?", (now - 30 * 86400,))
        return [dict(row) for row in con.execute("SELECT id,state,title,progress,filename,error,detail,created FROM jobs WHERE request_id NOT LIKE 'probe:%' ORDER BY CASE WHEN state IN ('queued','resolving','downloading','converting','cleaning','verifying','ready','finalizing') THEN 0 WHEN state='error' AND detail IN (?,?,?) THEN 1 ELSE 2 END, CASE WHEN state IN ('done','error','cancelled','interrupted') THEN updated ELSE created END DESC LIMIT 50", SAVE_ERRORS)]


def busy():
    list_jobs()  # Apply the existing stale-worker recovery before counting.
    with connection() as con:
        return con.execute("SELECT count(*) FROM jobs WHERE state IN ('queued','resolving','downloading','converting','cleaning','verifying','ready','finalizing')").fetchone()[0] > 0


def prune_probes(before):
    with connection() as con:
        removed = con.execute("DELETE FROM jobs WHERE request_id LIKE 'probe:%' AND state IN ('done','error','cancelled','interrupted') AND created < ? RETURNING id", (before,)).fetchall()
    for row in removed:
        # A cancelled probe may exit from its watchdog without a finally block.
        try: _lease(row["id"], False).unlink(missing_ok=True)
        except OSError: pass


def clear():
    with connection() as con:
        removed = con.execute("""DELETE FROM jobs
            WHERE state IN ('done','error','cancelled','interrupted') AND request_id NOT LIKE 'probe:%'
            AND NOT (state='error' AND COALESCE(detail, '') IN (?,?,?))
            RETURNING id""", SAVE_ERRORS).fetchall()
        return [row["id"] for row in removed]
