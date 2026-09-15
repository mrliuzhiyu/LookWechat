BEGIN;
CREATE INDEX IF NOT EXISTS records_conversation ON records(account_id,conversation_id,occurred_at,id);
CREATE INDEX IF NOT EXISTS records_origin ON records(coalesce(json_extract(payload,'$.details.origin'),'chat'),occurred_at DESC);
PRAGMA user_version=2;
COMMIT;
