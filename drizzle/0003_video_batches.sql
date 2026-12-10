ALTER TABLE videos ADD COLUMN youtube_id TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX unique_course_youtube ON videos(course_id,youtube_id) WHERE youtube_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE video_batches (
 id TEXT PRIMARY KEY,
 course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
 owner_id TEXT NOT NULL REFERENCES users(id),
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX video_batches_course ON video_batches(course_id,created_at);
--> statement-breakpoint
CREATE TABLE video_jobs (
 id TEXT PRIMARY KEY,
 batch_id TEXT NOT NULL REFERENCES video_batches(id) ON DELETE CASCADE,
 course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
 title TEXT NOT NULL,
 source TEXT NOT NULL CHECK(source IN ('file','youtube')),
 source_url TEXT,
 youtube_id TEXT,
 mirror_status TEXT NOT NULL DEFAULT 'off',
 mirror_session TEXT,
 mirror_offset INTEGER NOT NULL DEFAULT 0,
 mirror_lease TEXT,
 mirror_until INTEGER,
 mirror_url TEXT,
 mirror_error TEXT,
 name TEXT,
 mime TEXT,
 size INTEGER,
 fingerprint TEXT,
 upload_id TEXT,
 uploaded_at INTEGER,
 status TEXT NOT NULL CHECK(status IN ('uploading','queued','processing','completed','failed')),
 error TEXT,
 failure_stage TEXT,
 attempt INTEGER NOT NULL DEFAULT 0,
 lease TEXT,
 lease_until INTEGER,
 progress INTEGER NOT NULL DEFAULT 0,
 updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX video_jobs_course ON video_jobs(course_id,batch_id);
--> statement-breakpoint
CREATE TABLE video_parts (
 job_id TEXT NOT NULL REFERENCES video_jobs(id) ON DELETE CASCADE,
 number INTEGER NOT NULL,
 etag TEXT NOT NULL,
 size INTEGER NOT NULL,
 PRIMARY KEY(job_id,number)
);
--> statement-breakpoint
ALTER TABLE course_media_cleanup ADD COLUMN upload_id TEXT;
--> statement-breakpoint
CREATE TRIGGER video_cleanup_pending BEFORE DELETE ON courses BEGIN
  INSERT OR IGNORE INTO course_media_cleanup(id,course_id,upload_id)
  SELECT id,course_id,CASE WHEN uploaded_at IS NULL THEN upload_id ELSE NULL END FROM video_jobs WHERE course_id=OLD.id AND source='file';
END;

