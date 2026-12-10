ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE platform_announcements ADD COLUMN course_id TEXT;
--> statement-breakpoint
CREATE TABLE course_media_cleanup (id TEXT PRIMARY KEY, course_id TEXT NOT NULL);
--> statement-breakpoint
CREATE TRIGGER course_after_delete AFTER DELETE ON courses BEGIN
  INSERT OR IGNORE INTO course_media_cleanup(id,course_id) SELECT id,course_id FROM media_files WHERE course_id=OLD.id;
  DELETE FROM media_files WHERE course_id=OLD.id;
  DELETE FROM progress WHERE video_id IN (SELECT id FROM videos WHERE course_id=OLD.id);
  DELETE FROM segments WHERE video_id IN (SELECT id FROM videos WHERE course_id=OLD.id);
  DELETE FROM videos WHERE course_id=OLD.id;
  DELETE FROM questions WHERE course_id=OLD.id;
  DELETE FROM shorts WHERE course_id=OLD.id;
  DELETE FROM enrollments WHERE course_id=OLD.id;
  DELETE FROM platform_announcements WHERE course_id=OLD.id;
  UPDATE line_links SET course_id=NULL WHERE course_id=OLD.id;
END;
--> statement-breakpoint
CREATE TRIGGER course_after_unpublish AFTER UPDATE OF published ON courses
WHEN OLD.published=1 AND NEW.published<>1 BEGIN
  UPDATE line_links SET course_id=NULL WHERE course_id=OLD.id;
END;
--> statement-breakpoint
CREATE TRIGGER enrollment_after_revoke AFTER DELETE ON enrollments BEGIN
  UPDATE line_links SET course_id=NULL WHERE user_id=OLD.user_id AND course_id=OLD.course_id;
END;
--> statement-breakpoint
CREATE TRIGGER course_notice_on_create AFTER INSERT ON courses
WHEN NEW.id<>'demo' AND NEW.published=1 BEGIN
  INSERT INTO platform_announcements(id,title,body,course_id)
  VALUES('published-'||NEW.id,'課程已發布',NEW.title,NEW.id);
END;
--> statement-breakpoint
CREATE TRIGGER course_notice_on_publish AFTER UPDATE OF published ON courses
WHEN OLD.published<>1 AND NEW.published=1 BEGIN
  INSERT OR REPLACE INTO platform_announcements(id,title,body,course_id)
  VALUES('published-'||NEW.id,'課程已發布',NEW.title,NEW.id);
END;

