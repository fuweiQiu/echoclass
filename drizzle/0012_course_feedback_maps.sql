CREATE TABLE question_shares (
  question_id TEXT PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  teacher_id TEXT NOT NULL,
  shared_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX question_shares_teacher ON question_shares(course_id,teacher_id);
--> statement-breakpoint
CREATE TABLE question_share_versions (
  course_id TEXT PRIMARY KEY REFERENCES courses(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TRIGGER question_share_added AFTER INSERT ON question_shares BEGIN
  INSERT INTO question_share_versions VALUES(NEW.course_id,1)
    ON CONFLICT(course_id) DO UPDATE SET revision=revision+1;
END;
--> statement-breakpoint
CREATE TRIGGER question_share_removed BEFORE DELETE ON question_shares
WHEN EXISTS(SELECT 1 FROM courses WHERE id=OLD.course_id)
BEGIN
  INSERT INTO question_share_versions VALUES(OLD.course_id,1)
    ON CONFLICT(course_id) DO UPDATE SET revision=revision+1;
END;
--> statement-breakpoint
CREATE TRIGGER question_share_unenrolled AFTER DELETE ON enrollments BEGIN
  DELETE FROM question_shares WHERE course_id=OLD.course_id
    AND question_id IN (SELECT id FROM questions WHERE user_id=OLD.user_id AND course_id=OLD.course_id);
END;
--> statement-breakpoint
CREATE TRIGGER question_share_course_changed AFTER UPDATE OF teacher_id,published ON courses
WHEN NEW.teacher_id<>OLD.teacher_id OR (OLD.published=1 AND NEW.published<>1)
BEGIN
  DELETE FROM question_shares WHERE course_id=NEW.id;
END;
--> statement-breakpoint
CREATE TRIGGER question_share_student_inactive AFTER UPDATE OF role,disabled ON users
WHEN NEW.role<>'student' OR NEW.disabled<>0
BEGIN
  DELETE FROM question_shares WHERE question_id IN (SELECT id FROM questions WHERE user_id=NEW.id);
END;
--> statement-breakpoint
CREATE TABLE course_learning_maps (
  course_id TEXT PRIMARY KEY REFERENCES courses(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  draft TEXT NOT NULL,
  published TEXT,
  published_at INTEGER
);
