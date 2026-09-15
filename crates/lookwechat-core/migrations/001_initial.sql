CREATE TABLE records (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    account_id TEXT NOT NULL,
    stream_id TEXT NOT NULL,
    source_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    payload TEXT NOT NULL,
    saved INTEGER NOT NULL DEFAULT 0 CHECK(saved IN (0, 1))
);
CREATE INDEX records_time ON records(occurred_at DESC, id);
CREATE INDEX records_kind ON records(kind, occurred_at DESC);
CREATE TABLE cursors (
    source TEXT NOT NULL,
    account_id TEXT NOT NULL,
    stream_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    PRIMARY KEY(source, account_id, stream_id)
);
PRAGMA user_version = 1;
