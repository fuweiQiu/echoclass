CREATE TABLE enrollment_history (
  id INTEGER PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  assigned_at TEXT,
  revoked_at TEXT
);
--> statement-breakpoint
CREATE UNIQUE INDEX enrollment_history_active ON enrollment_history(course_id,user_id) WHERE revoked_at IS NULL;
--> statement-breakpoint
CREATE INDEX enrollment_history_course ON enrollment_history(course_id,revoked_at DESC,id DESC);
--> statement-breakpoint
CREATE TRIGGER enrollment_history_added AFTER INSERT ON enrollments BEGIN
  INSERT INTO enrollment_history(course_id,user_id,assigned_at) VALUES(NEW.course_id,NEW.user_id,CURRENT_TIMESTAMP);
END;
--> statement-breakpoint
CREATE TRIGGER enrollment_history_revoked AFTER DELETE ON enrollments
WHEN EXISTS(SELECT 1 FROM courses WHERE id=OLD.course_id) BEGIN
  INSERT INTO enrollment_history(course_id,user_id)
  SELECT OLD.course_id,OLD.user_id WHERE NOT EXISTS(
    SELECT 1 FROM enrollment_history WHERE course_id=OLD.course_id AND user_id=OLD.user_id AND revoked_at IS NULL);
  UPDATE enrollment_history SET revoked_at=CURRENT_TIMESTAMP
  WHERE course_id=OLD.course_id AND user_id=OLD.user_id AND revoked_at IS NULL;
END;
--> statement-breakpoint
CREATE TABLE video_processor_health (
  id TEXT PRIMARY KEY,
  checked_at INTEGER NOT NULL,
  state TEXT NOT NULL
);
