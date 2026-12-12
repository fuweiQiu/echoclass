ALTER TABLE line_codes ADD COLUMN course_id TEXT;
--> statement-breakpoint
ALTER TABLE line_links ADD COLUMN context_id TEXT;
--> statement-breakpoint
ALTER TABLE line_links ADD COLUMN selection_id TEXT;
--> statement-breakpoint
ALTER TABLE line_links ADD COLUMN selection_expires INTEGER;
--> statement-breakpoint
ALTER TABLE questions ADD COLUMN line_context TEXT;
--> statement-breakpoint
ALTER TABLE line_receipts ADD COLUMN claim_id TEXT;
--> statement-breakpoint
ALTER TABLE line_receipts ADD COLUMN claim_until INTEGER;
--> statement-breakpoint
CREATE INDEX question_line_context ON questions(line_context,created_at);
--> statement-breakpoint
CREATE TRIGGER line_clear_context AFTER UPDATE OF course_id ON line_links
WHEN OLD.course_id IS NOT NULL AND NEW.course_id IS NULL BEGIN
  UPDATE line_links SET context_id=NULL,selection_id=NULL,selection_expires=NULL WHERE line_id=NEW.line_id;
END;
--> statement-breakpoint
ALTER TABLE platform_announcements ADD COLUMN audience TEXT NOT NULL DEFAULT 'legacy';
--> statement-breakpoint
ALTER TABLE platform_announcements ADD COLUMN urgent INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE platform_announcements ADD COLUMN target_id TEXT;
--> statement-breakpoint
CREATE TABLE announcement_recipients(
  announcement_id TEXT NOT NULL REFERENCES platform_announcements(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  PRIMARY KEY(announcement_id,user_id)
);
--> statement-breakpoint
CREATE INDEX announcement_recipient_user ON announcement_recipients(user_id,announcement_id);
--> statement-breakpoint
CREATE TRIGGER announcement_send_to_students AFTER INSERT ON platform_announcements
WHEN NEW.audience='students' BEGIN
  INSERT INTO announcement_recipients(announcement_id,user_id)
  SELECT NEW.id,id FROM users WHERE role='student' AND disabled=0;
END;
--> statement-breakpoint
CREATE TABLE announcement_reads(
  announcement_id TEXT NOT NULL REFERENCES platform_announcements(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  read_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(announcement_id,user_id)
);
--> statement-breakpoint
ALTER TABLE shorts ADD COLUMN owner_id TEXT;
--> statement-breakpoint
ALTER TABLE shorts ADD COLUMN review_reason TEXT;
--> statement-breakpoint
CREATE TRIGGER short_return_notice AFTER UPDATE OF status ON shorts
WHEN NEW.status='returned' AND OLD.status<>'returned' BEGIN
  INSERT INTO platform_announcements(id,title,body,course_id,audience,target_id)
  VALUES('short-return-'||lower(hex(randomblob(16))), '短影音成品退回修改',
    NEW.title||char(10)||COALESCE(NEW.review_reason,'請修改後重新送審。'),NEW.course_id,'individual',NEW.id);
END;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN created_at TEXT;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN daily_question_limit INTEGER;
--> statement-breakpoint
CREATE TRIGGER user_record_created_at AFTER INSERT ON users WHEN NEW.created_at IS NULL BEGIN
  UPDATE users SET created_at=CURRENT_TIMESTAMP WHERE id=NEW.id;
END;
--> statement-breakpoint
CREATE TRIGGER user_access_change AFTER UPDATE OF role,disabled ON users
WHEN OLD.role<>NEW.role OR OLD.disabled<>NEW.disabled BEGIN
  DELETE FROM sessions WHERE user_id=NEW.id;
  DELETE FROM line_links WHERE user_id=NEW.id AND (NEW.role<>'student' OR NEW.disabled<>0);
  DELETE FROM line_codes WHERE user_id=NEW.id AND (NEW.role<>'student' OR NEW.disabled<>0);
END;
--> statement-breakpoint
CREATE TABLE activity_events(
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT,
  course_id TEXT,
  course_title TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX activity_events_time ON activity_events(created_at DESC);
--> statement-breakpoint
CREATE VIEW activity_history AS
  SELECT id,kind,user_id,user_name,course_id,course_title,created_at FROM activity_events
  UNION ALL SELECT 'question:'||q.id,'question',q.user_id,u.name,q.course_id,c.title,q.created_at
  FROM questions q LEFT JOIN users u ON u.id=q.user_id LEFT JOIN courses c ON c.id=q.course_id
  WHERE q.created_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM activity_events a WHERE a.id='question:'||q.id)
  UNION ALL SELECT v.id,'video_open',v.user_id,u.name,v.course_id,c.title,v.created_at
  FROM video_watch_events v LEFT JOIN users u ON u.id=v.user_id LEFT JOIN courses c ON c.id=v.course_id
  WHERE v.kind='open' AND NOT EXISTS(SELECT 1 FROM activity_events a WHERE a.id=v.id);
--> statement-breakpoint
CREATE TRIGGER activity_keep_deleted_course BEFORE DELETE ON courses BEGIN
  INSERT OR IGNORE INTO activity_events(id,kind,user_id,user_name,course_id,course_title,created_at)
  SELECT id,kind,user_id,user_name,course_id,course_title,created_at FROM activity_history WHERE course_id=OLD.id;
END;
--> statement-breakpoint
CREATE TRIGGER activity_question AFTER INSERT ON questions BEGIN
  INSERT INTO activity_events(id,kind,user_id,user_name,course_id,course_title,created_at)
  VALUES('question:'||NEW.id,'question',NEW.user_id,(SELECT name FROM users WHERE id=NEW.user_id),
    NEW.course_id,(SELECT title FROM courses WHERE id=NEW.course_id),COALESCE(NEW.created_at,CURRENT_TIMESTAMP));
END;
--> statement-breakpoint
CREATE TRIGGER activity_video_open AFTER INSERT ON video_watch_events WHEN NEW.kind='open' BEGIN
  INSERT INTO activity_events(id,kind,user_id,user_name,course_id,course_title,created_at)
  VALUES(NEW.id,'video_open',NEW.user_id,(SELECT name FROM users WHERE id=NEW.user_id),
    NEW.course_id,(SELECT title FROM courses WHERE id=NEW.course_id),NEW.created_at);
END;
