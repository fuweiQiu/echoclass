CREATE TABLE video_quiz_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK(state IN ('generating','ready','graded','failed')),
  started_at INTEGER NOT NULL,
  items TEXT,
  answers TEXT,
  score INTEGER,
  passed INTEGER CHECK(passed IN (0,1))
);
--> statement-breakpoint
CREATE INDEX video_quiz_scope ON video_quiz_attempts(user_id,course_id,video_id,started_at);
--> statement-breakpoint
CREATE INDEX video_quiz_daily ON video_quiz_attempts(user_id,started_at);
--> statement-breakpoint
CREATE UNIQUE INDEX video_quiz_in_progress ON video_quiz_attempts(user_id,course_id,video_id)
  WHERE state IN ('generating','ready');
--> statement-breakpoint
INSERT INTO video_quiz_attempts(id,user_id,course_id,video_id,state,started_at,items,answers,score,passed)
SELECT a.id,a.user_id,a.course_id,m.video_id,'graded',a.started_at,a.items,a.answers,a.score,
       a.score*3>=json_array_length(a.items)*2
FROM course_quiz_attempts a
JOIN course_video_scope m ON m.course_id=a.course_id AND m.video_id=json_extract(a.items,'$[0].source.video_id')
JOIN users u ON u.id=a.user_id
JOIN videos v ON v.id=m.video_id
WHERE a.phase='post' AND a.state='graded' AND a.score IS NOT NULL AND json_array_length(a.items)>0
  AND NOT EXISTS (
    SELECT 1 FROM json_each(a.items) i WHERE json_extract(i.value,'$.source.video_id') IS NOT m.video_id
  );
