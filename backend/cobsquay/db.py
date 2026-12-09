"""SQLite 连接与迁移。"""

from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

DEFAULT_DB = "data/cobsquay.sqlite"


def db_path() -> str:
    return os.environ.get("COBSQUAY_DB", DEFAULT_DB)


def ensure_data_dir(path: str) -> None:
    parent = Path(path).parent
    parent.mkdir(parents=True, exist_ok=True)


def connect() -> sqlite3.Connection:
    path = db_path()
    ensure_data_dir(path)
    # timeout 让 BEGIN IMMEDIATE 在争用时排队等待，而不是立即报锁。
    conn = sqlite3.connect(path, check_same_thread=False, timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 8000")
    return conn


@contextmanager
def transaction() -> Iterator[sqlite3.Connection]:
    conn = connect()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@contextmanager
def immediate_transaction() -> Iterator[sqlite3.Connection]:
    """
    写事务：BEGIN IMMEDIATE 先拿写锁，让“同槽两路”串行化。
    交错 ESC 争用若走默认 DEFERRED，两路可同时读到“槽位为空”再各写一笔，
    出现两笔一起成功。这里显式加锁，保证同槽只出一笔。
    """
    conn = connect()
    begun = False
    try:
        conn.isolation_level = None  # 手动事务
        conn.execute("BEGIN IMMEDIATE")
        begun = True
        yield conn
        conn.execute("COMMIT")
    except Exception:
        if begun:
            try:
                conn.execute("ROLLBACK")
            except sqlite3.Error:
                pass
        raise
    finally:
        conn.close()


SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS frame_versions (
    id INTEGER PRIMARY KEY,
    magic_hex TEXT UNIQUE NOT NULL,
    label TEXT NOT NULL,
    registered INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS berths (
    id INTEGER PRIMARY KEY,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    lane TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS telemetry_feeds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    berth_id INTEGER NOT NULL REFERENCES berths(id),
    hoist_label TEXT NOT NULL,
    raw_hex TEXT NOT NULL,
    payload_preview TEXT NOT NULL,
    stuffed_hex TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sandbox_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    feed_id INTEGER REFERENCES telemetry_feeds(id),
    frame_hex TEXT NOT NULL,
    decode_ok INTEGER NOT NULL,
    slip_error TEXT,
    cobs_error TEXT,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS formal_hoist_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    feed_id INTEGER NOT NULL REFERENCES telemetry_feeds(id),
    berth_id INTEGER NOT NULL REFERENCES berths(id),
    hoist_label TEXT NOT NULL,
    sequence_no INTEGER NOT NULL,
    payload_hex TEXT NOT NULL,
    frame_version_id INTEGER REFERENCES frame_versions(id),
    slot_key TEXT,
    committed_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(berth_id, sequence_no)
);

CREATE TABLE IF NOT EXISTS slot_registry (
    slot_key TEXT PRIMARY KEY,
    berth_id INTEGER NOT NULL REFERENCES berths(id),
    policy TEXT NOT NULL,
    state TEXT NOT NULL,
    first_feed_id INTEGER REFERENCES telemetry_feeds(id),
    winner_feed_id INTEGER REFERENCES telemetry_feeds(id),
    formal_entry_id INTEGER REFERENCES formal_hoist_entries(id),
    decided_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS slot_drafts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slot_key TEXT NOT NULL,
    feed_id INTEGER NOT NULL REFERENCES telemetry_feeds(id),
    berth_id INTEGER NOT NULL REFERENCES berths(id),
    segment TEXT,
    frame_hex TEXT NOT NULL,
    frame_version_id INTEGER REFERENCES frame_versions(id),
    policy TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    reason_code TEXT NOT NULL,
    reason_text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(slot_key, feed_id)
);

CREATE TABLE IF NOT EXISTS slot_adjudications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slot_key TEXT NOT NULL,
    policy TEXT NOT NULL,
    choice TEXT NOT NULL,
    adopted_feed_id INTEGER REFERENCES telemetry_feeds(id),
    adopted_formal_id INTEGER REFERENCES formal_hoist_entries(id),
    rejected_feed_id INTEGER REFERENCES telemetry_feeds(id),
    actor TEXT NOT NULL,
    note TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS refuse_frames (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    frame_hex TEXT NOT NULL,
    reason_code TEXT NOT NULL,
    reason_text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS lineperf_samples (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    berth_id INTEGER NOT NULL REFERENCES berths(id),
    bps REAL NOT NULL,
    budget_bps REAL NOT NULL,
    stable INTEGER NOT NULL,
    kit_green INTEGER NOT NULL DEFAULT 0,
    sampled_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS hoist_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action TEXT NOT NULL,
    detail TEXT NOT NULL,
    actor TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
"""


def _ensure_formal_slot_column(conn: sqlite3.Connection) -> None:
    cols = {row[1] for row in conn.execute("PRAGMA table_info(formal_hoist_entries)")}
    if "slot_key" not in cols:
        conn.execute("ALTER TABLE formal_hoist_entries ADD COLUMN slot_key TEXT")
    # 同槽唯一：正式区内一个槽位至多一笔。部分索引允许普通（无槽）吊次多行。
    conn.execute(
        """
        CREATE UNIQUE INDEX IF NOT EXISTS idx_formal_slot_unique
        ON formal_hoist_entries(slot_key) WHERE slot_key IS NOT NULL
        """
    )


def migrate(conn: sqlite3.Connection | None = None) -> None:
    own = conn is None
    if own:
        conn = connect()
    assert conn is not None
    conn.executescript(SCHEMA)
    _ensure_formal_slot_column(conn)
    if own:
        conn.commit()
        conn.close()