CREATE TABLE video_mounts (
 course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
 video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
 PRIMARY KEY(course_id,video_id)
);
--> statement-breakpoint
CREATE INDEX mounted_video ON video_mounts(video_id);
--> statement-breakpoint
CREATE VIEW course_video_scope AS
 SELECT course_id,id AS video_id FROM videos
 UNION ALL SELECT course_id,video_id FROM video_mounts;
--> statement-breakpoint
CREATE TABLE course_content_version (course_id TEXT PRIMARY KEY REFERENCES courses(id) ON DELETE CASCADE, revision INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE faq_cache (course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE, query TEXT NOT NULL, response TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(course_id,query));
--> statement-breakpoint
CREATE TABLE youtube_privacy_cleanup (youtube_id TEXT PRIMARY KEY, course_id TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE video_watch (
 user_id TEXT NOT NULL, video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
 ranges TEXT NOT NULL DEFAULT '[]', position REAL NOT NULL DEFAULT 0, duration REAL NOT NULL DEFAULT 0,
 version INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL,
 PRIMARY KEY(user_id,video_id)
);
--> statement-breakpoint
CREATE TABLE video_watch_events (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL, course_id TEXT NOT NULL, video_id TEXT,
 kind TEXT NOT NULL CHECK(kind IN ('open','complete')), created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX video_watch_events_course ON video_watch_events(course_id,created_at);
--> statement-breakpoint
CREATE TABLE conversations (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL, course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
 title TEXT NOT NULL, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX conversations_user ON conversations(user_id,course_id,updated_at DESC);
--> statement-breakpoint
CREATE TABLE qa_turns (
 id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
 question TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','failed','completed')),
 error TEXT, lease TEXT, until INTEGER,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX qa_turns_conversation ON qa_turns(conversation_id);
--> statement-breakpoint
CREATE TABLE question_usage (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
--> statement-breakpoint
CREATE INDEX usage_user_date ON question_usage(user_id,created_at);
--> statement-breakpoint
CREATE INDEX usage_date ON question_usage(created_at);
--> statement-breakpoint
INSERT OR IGNORE INTO question_usage(id,user_id,created_at)
 SELECT id,user_id,COALESCE(created_at,CURRENT_TIMESTAMP) FROM questions;
--> statement-breakpoint
INSERT INTO conversations(id,user_id,course_id,title,updated_at)
 SELECT 'legacy:'||q.user_id||':'||q.course_id,q.user_id,q.course_id,'先前的課程問答',MAX(q.created_at)
 FROM questions q JOIN courses c ON c.id=q.course_id WHERE q.id NOT LIKE 'line-%'
 GROUP BY q.user_id,q.course_id;
--> statement-breakpoint
INSERT INTO qa_turns(id,conversation_id,question,state,created_at)
 SELECT q.id,'legacy:'||q.user_id||':'||q.course_id,q.question,'completed',q.created_at
 FROM questions q JOIN courses c ON c.id=q.course_id WHERE q.id NOT LIKE 'line-%';
--> statement-breakpoint
CREATE TRIGGER mounted_after_insert AFTER INSERT ON video_mounts BEGIN
  INSERT INTO course_content_version VALUES(NEW.course_id,1) ON CONFLICT(course_id) DO UPDATE SET revision=revision+1;
  DELETE FROM faq_cache WHERE course_id=NEW.course_id;
END;
--> statement-breakpoint
CREATE TRIGGER mounted_before_delete BEFORE DELETE ON video_mounts WHEN EXISTS(SELECT 1 FROM courses WHERE id=OLD.course_id) BEGIN
  INSERT INTO course_content_version VALUES(OLD.course_id,1) ON CONFLICT(course_id) DO UPDATE SET revision=revision+1;
  DELETE FROM faq_cache WHERE course_id=OLD.course_id;
END;
--> statement-breakpoint
CREATE TRIGGER video_before_delete BEFORE DELETE ON videos BEGIN
  INSERT INTO course_content_version SELECT c.id,1 FROM courses c
    WHERE c.id IN (SELECT course_id FROM course_video_scope WHERE video_id=OLD.id)
    ON CONFLICT(course_id) DO UPDATE SET revision=revision+1;
  DELETE FROM faq_cache WHERE course_id IN (SELECT course_id FROM course_video_scope WHERE video_id=OLD.id);
  INSERT OR IGNORE INTO course_media_cleanup(id,course_id,upload_id)
    SELECT id,course_id,NULL FROM media_files WHERE kind='lesson' AND (id=OLD.id OR
      ('/api/manage/media/'||id=OLD.url AND NOT EXISTS(SELECT 1 FROM videos WHERE url=OLD.url AND id<>OLD.id)));
  INSERT OR IGNORE INTO course_media_cleanup(id,course_id,upload_id)
    SELECT id,course_id,CASE WHEN uploaded_at IS NULL THEN upload_id ELSE NULL END FROM video_jobs WHERE id=OLD.id AND source='file';
  INSERT OR IGNORE INTO youtube_privacy_cleanup(youtube_id,course_id)
    SELECT OLD.youtube_id,OLD.course_id FROM video_jobs WHERE id=OLD.id AND mirror_status='completed' AND OLD.youtube_id IS NOT NULL;
  DELETE FROM media_files WHERE kind='lesson' AND (id=OLD.id OR
    ('/api/manage/media/'||id=OLD.url AND NOT EXISTS(SELECT 1 FROM videos WHERE url=OLD.url AND id<>OLD.id)));
  DELETE FROM segments WHERE video_id=OLD.id;
  DELETE FROM progress WHERE video_id=OLD.id;
  DELETE FROM platform_announcements WHERE id='video-ready-'||OLD.id;
  UPDATE video_watch_events SET video_id=NULL WHERE video_id=OLD.id;
  DELETE FROM video_jobs WHERE id=OLD.id;
END;
--> statement-breakpoint
CREATE TRIGGER course_before_video_cleanup BEFORE DELETE ON courses BEGIN
  INSERT OR IGNORE INTO youtube_privacy_cleanup(youtube_id,course_id)
    SELECT v.youtube_id,v.course_id FROM videos v JOIN video_jobs j ON j.id=v.id
    WHERE v.course_id=OLD.id AND j.mirror_status='completed' AND v.youtube_id IS NOT NULL;
END;

