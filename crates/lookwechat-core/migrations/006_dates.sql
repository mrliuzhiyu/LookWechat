BEGIN IMMEDIATE;
ALTER TABLE record_index ADD COLUMN timestamp_known INTEGER NOT NULL DEFAULT 1;
-- Scan source rows once and only update unknown timestamps; avoid random payload reads and rewriting every indexed body.
UPDATE record_index SET timestamp_known=0 WHERE id IN (SELECT id FROM records WHERE json_extract(payload,'$.details.timestamp_known')=0);
DROP TRIGGER records_index_insert;
CREATE TRIGGER records_index_insert AFTER INSERT ON records BEGIN
 INSERT INTO record_index VALUES(new.id,new.source,new.account_id,new.conversation_id,new.kind,new.title,new.body,new.occurred_at,new.saved,
 coalesce(json_extract(new.payload,'$.details.origin'),'chat'),coalesce(json_extract(new.payload,'$.details.source_saved'),0),
 coalesce(json_extract(new.payload,'$.conversation_name'),''),coalesce(json_extract(new.payload,'$.details.sender'),''),
 coalesce(json_extract(new.payload,'$.url'),''),coalesce(json_extract(new.payload,'$.details.asset_key'),''),coalesce(json_extract(new.payload,'$.details.timestamp_known'),1));
END;
CREATE TRIGGER records_index_time_update AFTER UPDATE ON records BEGIN
 UPDATE record_index SET timestamp_known=coalesce(json_extract(new.payload,'$.details.timestamp_known'),1) WHERE id=new.id;
END;
CREATE INDEX idx_read_time ON record_index(occurred_at DESC,id);
PRAGMA user_version=6;
COMMIT;
