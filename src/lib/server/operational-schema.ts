export const operationalSchema = `
CREATE TABLE IF NOT EXISTS observation_prices (
 monitor_id TEXT NOT NULL, fingerprint TEXT NOT NULL, price_minor INTEGER NOT NULL CHECK(price_minor>=0),
 PRIMARY KEY(monitor_id,fingerprint),
 FOREIGN KEY(monitor_id,fingerprint) REFERENCES observations(monitor_id,fingerprint) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS location_mappings (
 provider TEXT NOT NULL, city_key TEXT NOT NULL, scope TEXT NOT NULL,
 slug TEXT NOT NULL, version INTEGER NOT NULL, verified_at INTEGER NOT NULL,
 PRIMARY KEY(provider, city_key, scope)
);
CREATE TABLE IF NOT EXISTS search_jobs (
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 payload TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'queued',code TEXT NOT NULL DEFAULT 'QUEUED',
 created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS search_jobs_pending ON search_jobs(state,created_at);
CREATE TABLE IF NOT EXISTS diagnostic_jobs (
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 kind TEXT NOT NULL,payload TEXT,state TEXT NOT NULL DEFAULT 'queued',code TEXT NOT NULL DEFAULT 'QUEUED',
 offers INTEGER,created_at INTEGER NOT NULL,started_at INTEGER,completed_at INTEGER
);
CREATE INDEX IF NOT EXISTS diagnostic_jobs_pending ON diagnostic_jobs(state,created_at);
CREATE TABLE IF NOT EXISTS query_runs (
 id TEXT PRIMARY KEY,monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
 provider TEXT NOT NULL,travel_date TEXT NOT NULL,started_at INTEGER NOT NULL,completed_at INTEGER,code TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS query_runs_monitor ON query_runs(monitor_id,started_at);
CREATE TABLE IF NOT EXISTS password_recovery (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,id TEXT NOT NULL,phone TEXT NOT NULL,
 code_hash TEXT,code TEXT,status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS public_cache (
 key TEXT PRIMARY KEY,payload TEXT NOT NULL,expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS public_cache_expiry ON public_cache(expires_at);
CREATE TABLE IF NOT EXISTS provider_health (
 id TEXT PRIMARY KEY,last_ok_at INTEGER,last_fail_at INTEGER,last_code TEXT,
 blocked_until INTEGER NOT NULL DEFAULT 0,ok_count INTEGER NOT NULL DEFAULT 0,
 fail_count INTEGER NOT NULL DEFAULT 0,window_start INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS email_contacts (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,email_hash TEXT NOT NULL,
 code_hash TEXT,attempts INTEGER NOT NULL DEFAULT 0,expires_at INTEGER NOT NULL DEFAULT 0,
 verified INTEGER NOT NULL DEFAULT 0,enabled INTEGER NOT NULL DEFAULT 0,updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS email_deliveries (
 alert_id TEXT PRIMARY KEY REFERENCES alerts(id) ON DELETE CASCADE,user_id TEXT NOT NULL,
 status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL,sent_at INTEGER
);
CREATE INDEX IF NOT EXISTS email_deliveries_pending ON email_deliveries(status,next_at);
CREATE TABLE IF NOT EXISTS devices (
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 key_hash TEXT NOT NULL UNIQUE,public_key TEXT NOT NULL,created_at INTEGER NOT NULL,last_seen_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS devices_owner ON devices(user_id);
CREATE TABLE IF NOT EXISTS device_challenges (nonce TEXT PRIMARY KEY,expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS monitor_device_runs (
 monitor_id TEXT PRIMARY KEY REFERENCES monitors(id) ON DELETE CASCADE,cursor INTEGER NOT NULL DEFAULT 0,checked_at INTEGER NOT NULL
);`;
