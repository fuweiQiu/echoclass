ALTER TABLE shorts ADD COLUMN script_state TEXT NOT NULL DEFAULT 'legacy';
--> statement-breakpoint
ALTER TABLE shorts ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE shorts ADD COLUMN active_version INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE short_script_versions(
  short_id TEXT NOT NULL REFERENCES shorts(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  storyboard TEXT NOT NULL,
  generator TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(short_id,version)
);
--> statement-breakpoint
CREATE TABLE short_script_reviews(
  id TEXT PRIMARY KEY,
  short_id TEXT NOT NULL REFERENCES shorts(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  decision TEXT NOT NULL,
  feedback TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX short_script_review_history ON short_script_reviews(short_id,created_at);
--> statement-breakpoint
CREATE TABLE short_assets(
  id TEXT PRIMARY KEY,
  short_id TEXT NOT NULL REFERENCES shorts(id) ON DELETE CASCADE,
  script_version INTEGER NOT NULL,
  uploader_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  fingerprint TEXT NOT NULL,
  synthetic INTEGER NOT NULL,
  confirmed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status TEXT NOT NULL DEFAULT 'uploading',
  upload_id TEXT,
  mirror_session TEXT,
  mirror_offset INTEGER NOT NULL DEFAULT 0,
  youtube_id TEXT,
  playable INTEGER NOT NULL DEFAULT 0,
  checked_at INTEGER NOT NULL DEFAULT 0,
  privacy_pending INTEGER NOT NULL DEFAULT 0,
  lease TEXT,
  lease_until INTEGER,
  provider_error TEXT,
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE UNIQUE INDEX short_one_active_asset ON short_assets(short_id)
  WHERE status IN ('uploading','queued','processing','pending','approved','published');
--> statement-breakpoint
CREATE INDEX short_asset_wall ON short_assets(status,published_at DESC,id DESC);
--> statement-breakpoint
CREATE TABLE short_asset_parts(
  asset_id TEXT NOT NULL REFERENCES short_assets(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  etag TEXT NOT NULL,
  size INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  PRIMARY KEY(asset_id,number)
);
--> statement-breakpoint
CREATE TABLE short_asset_reviews(
  asset_id TEXT PRIMARY KEY REFERENCES short_assets(id) ON DELETE CASCADE,
  decision TEXT NOT NULL,
  reason TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE TRIGGER short_asset_returned AFTER INSERT ON short_asset_reviews WHEN NEW.decision='reject' BEGIN
  UPDATE short_assets SET status='returned',playable=0,
    privacy_pending=CASE WHEN youtube_id IS NULL THEN 0 ELSE 1 END WHERE id=NEW.asset_id;
  INSERT INTO platform_announcements(id,title,body,course_id,audience,target_id)
  SELECT 'asset-return-'||a.id,'短影音成品退回修改',a.title||char(10)||NEW.reason,s.course_id,'individual',s.id
  FROM short_assets a JOIN shorts s ON s.id=a.short_id WHERE a.id=NEW.asset_id;
END;
--> statement-breakpoint
CREATE TRIGGER short_asset_cleanup BEFORE DELETE ON shorts BEGIN
  INSERT OR IGNORE INTO course_media_cleanup(id,course_id,upload_id)
  SELECT id,OLD.course_id,CASE WHEN status='uploading' THEN upload_id END FROM short_assets WHERE short_id=OLD.id;
  INSERT OR IGNORE INTO youtube_privacy_cleanup(youtube_id,course_id)
  SELECT youtube_id,OLD.course_id FROM short_assets WHERE short_id=OLD.id AND youtube_id IS NOT NULL;
END;
--> statement-breakpoint
ALTER TABLE issue_reports ADD COLUMN category TEXT NOT NULL DEFAULT 'other';
--> statement-breakpoint
ALTER TABLE issue_reports ADD COLUMN impact TEXT NOT NULL DEFAULT 'medium';
--> statement-breakpoint
ALTER TABLE issue_reports ADD COLUMN admin_note TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE issue_reports ADD COLUMN updated_at TEXT;
--> statement-breakpoint
ALTER TABLE issue_reports ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE INDEX issue_reports_owner ON issue_reports(user_id,created_at);
--> statement-breakpoint
CREATE TABLE issue_report_images(
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES issue_reports(id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX issue_report_images_report ON issue_report_images(report_id);
--> statement-breakpoint
CREATE TABLE issue_report_updates(
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES issue_reports(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  note TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX issue_report_update_history ON issue_report_updates(report_id,created_at);
