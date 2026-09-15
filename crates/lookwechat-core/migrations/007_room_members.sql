BEGIN;
ALTER TABLE profiles ADD COLUMN remark TEXT NOT NULL DEFAULT '';
CREATE TABLE room_members (
    account_id TEXT NOT NULL,
    room_id TEXT NOT NULL,
    username TEXT NOT NULL,
    name TEXT NOT NULL,
    PRIMARY KEY(account_id, room_id, username)
);
PRAGMA user_version=7;
COMMIT;
