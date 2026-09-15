BEGIN IMMEDIATE;
CREATE TABLE record_index (
 id TEXT PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,
 source TEXT NOT NULL,account_id TEXT NOT NULL,conversation_id TEXT NOT NULL,
 kind TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,occurred_at TEXT NOT NULL,
 saved INTEGER NOT NULL,origin TEXT NOT NULL,source_saved INTEGER NOT NULL,
 conversation_name TEXT NOT NULL,sender TEXT NOT NULL,url TEXT NOT NULL,asset_key TEXT NOT NULL
);
INSERT INTO record_index
 SELECT id,source,account_id,conversation_id,kind,title,body,occurred_at,saved,
 coalesce(json_extract(payload,'$.details.origin'),'chat'),
 coalesce(json_extract(payload,'$.details.source_saved'),0),
 coalesce(json_extract(payload,'$.conversation_name'),''),
 coalesce(json_extract(payload,'$.details.sender'),''),
 coalesce(json_extract(payload,'$.url'),''),
 coalesce(json_extract(payload,'$.details.asset_key'),'') FROM records;
CREATE INDEX idx_read_conversation ON record_index(account_id,conversation_id,occurred_at DESC,id);
CREATE INDEX idx_read_origin ON record_index(origin,occurred_at DESC);
CREATE INDEX idx_read_kind ON record_index(kind,occurred_at DESC);
CREATE INDEX idx_read_asset ON record_index(source,account_id,asset_key);
CREATE TRIGGER records_index_insert AFTER INSERT ON records BEGIN
 INSERT INTO record_index VALUES(new.id,new.source,new.account_id,new.conversation_id,new.kind,new.title,new.body,new.occurred_at,new.saved,
 coalesce(json_extract(new.payload,'$.details.origin'),'chat'),coalesce(json_extract(new.payload,'$.details.source_saved'),0),
 coalesce(json_extract(new.payload,'$.conversation_name'),''),coalesce(json_extract(new.payload,'$.details.sender'),''),
 coalesce(json_extract(new.payload,'$.url'),''),coalesce(json_extract(new.payload,'$.details.asset_key'),''));
END;
CREATE TRIGGER records_index_update AFTER UPDATE ON records BEGIN
 UPDATE record_index SET kind=new.kind,title=new.title,body=new.body,occurred_at=new.occurred_at,saved=new.saved,
 origin=coalesce(json_extract(new.payload,'$.details.origin'),'chat'),source_saved=coalesce(json_extract(new.payload,'$.details.source_saved'),0),
 conversation_name=coalesce(json_extract(new.payload,'$.conversation_name'),''),sender=coalesce(json_extract(new.payload,'$.details.sender'),''),
 url=coalesce(json_extract(new.payload,'$.url'),''),asset_key=coalesce(json_extract(new.payload,'$.details.asset_key'),'') WHERE id=new.id;
END;
PRAGMA user_version=3;
COMMIT;
