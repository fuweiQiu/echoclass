CREATE TABLE course_quiz_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  phase TEXT NOT NULL CHECK(phase IN ('pre','post')),
  state TEXT NOT NULL CHECK(state IN ('generating','ready','graded','skipped','failed')),
  started_at INTEGER NOT NULL,
  items TEXT,
  answers TEXT,
  score INTEGER
);
--> statement-breakpoint
CREATE INDEX course_quiz_student ON course_quiz_attempts(user_id,course_id,revision,started_at);
--> statement-breakpoint
CREATE INDEX course_quiz_daily ON course_quiz_attempts(user_id,started_at);
--> statement-breakpoint
CREATE UNIQUE INDEX course_quiz_in_progress ON course_quiz_attempts(user_id,course_id,revision)
  WHERE state IN ('generating','ready');
--> statement-breakpoint
CREATE UNIQUE INDEX course_quiz_pretest ON course_quiz_attempts(user_id,course_id,revision)
  WHERE phase='pre' AND state IN ('graded','skipped');
