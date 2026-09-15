BEGIN IMMEDIATE;
CREATE TABLE profiles(account_id TEXT NOT NULL,username TEXT NOT NULL,name TEXT NOT NULL,category TEXT NOT NULL,avatar_key TEXT NOT NULL,PRIMARY KEY(account_id,username));
CREATE TABLE visuals(key TEXT PRIMARY KEY,account_id TEXT NOT NULL,locator TEXT NOT NULL,signature TEXT NOT NULL,status TEXT NOT NULL,payload TEXT NOT NULL);
CREATE INDEX idx_visual_locator ON visuals(account_id,locator);
PRAGMA user_version=4;
COMMIT;
