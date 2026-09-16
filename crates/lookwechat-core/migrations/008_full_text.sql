BEGIN IMMEDIATE;
-- Keep literal substring semantics. SQLite lower() and a case-sensitive tokenizer
-- agree on ASCII case folding; short queries retain the original exact fallback.
CREATE VIRTUAL TABLE record_fts USING fts5(text, tokenize='trigram case_sensitive 1');
INSERT INTO record_fts(rowid,text)
 SELECT rowid,lower(title||char(10)||body||char(10)||url||char(10)||conversation_name||char(10)||sender) FROM record_index;
CREATE TRIGGER read_fts_insert AFTER INSERT ON record_index BEGIN
 INSERT INTO record_fts(rowid,text) VALUES(new.rowid,lower(new.title||char(10)||new.body||char(10)||new.url||char(10)||new.conversation_name||char(10)||new.sender));
END;
CREATE TRIGGER read_fts_update AFTER UPDATE OF title,body,url,conversation_name,sender ON record_index
 WHEN old.title IS NOT new.title OR old.body IS NOT new.body OR old.url IS NOT new.url OR old.conversation_name IS NOT new.conversation_name OR old.sender IS NOT new.sender BEGIN
 UPDATE record_fts SET text=lower(new.title||char(10)||new.body||char(10)||new.url||char(10)||new.conversation_name||char(10)||new.sender) WHERE rowid=new.rowid;
END;
CREATE TRIGGER read_fts_delete AFTER DELETE ON record_index BEGIN
 DELETE FROM record_fts WHERE rowid=old.rowid;
END;
PRAGMA user_version=8;
COMMIT;
