BEGIN IMMEDIATE;
-- Cover grouping and latest-message lookup without loading every message body.
CREATE INDEX idx_read_chat_list ON record_index(origin,account_id,conversation_id,occurred_at DESC,id);
CREATE INDEX idx_read_stats ON record_index(saved,source);
PRAGMA user_version=5;
COMMIT;
