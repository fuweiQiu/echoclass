DELETE FROM sessions WHERE user_id IN ('demo-student','demo-teacher','demo-admin');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires);
--> statement-breakpoint
CREATE TABLE privacy_requests (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  email TEXT NOT NULL,
  details TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'received',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX privacy_requests_status_updated ON privacy_requests(status,updated_at);
