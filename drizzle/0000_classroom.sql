CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE COLLATE NOCASE,name TEXT NOT NULL,role TEXT NOT NULL,password TEXT NOT NULL,disabled INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE TABLE courses(id TEXT PRIMARY KEY,title TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',teacher_id TEXT NOT NULL,published INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE TABLE enrollments(user_id TEXT NOT NULL,course_id TEXT NOT NULL,PRIMARY KEY(user_id,course_id));
--> statement-breakpoint
CREATE TABLE videos(id TEXT PRIMARY KEY,course_id TEXT NOT NULL,title TEXT NOT NULL,url TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE segments(id TEXT PRIMARY KEY,video_id TEXT NOT NULL,start REAL NOT NULL,end REAL NOT NULL,text TEXT NOT NULL);
--> statement-breakpoint
CREATE INDEX segment_video ON segments(video_id);
--> statement-breakpoint
CREATE INDEX video_course ON videos(course_id);
--> statement-breakpoint
CREATE TABLE questions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,course_id TEXT NOT NULL,question TEXT NOT NULL,answer TEXT NOT NULL,sources TEXT NOT NULL DEFAULT '[]',created_at TEXT DEFAULT CURRENT_TIMESTAMP);
--> statement-breakpoint
CREATE INDEX question_owner ON questions(user_id,course_id,created_at);
--> statement-breakpoint
CREATE TABLE progress(user_id TEXT NOT NULL,video_id TEXT NOT NULL,PRIMARY KEY(user_id,video_id));
--> statement-breakpoint
CREATE TABLE sessions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE auth_limits(bucket TEXT PRIMARY KEY,attempts INTEGER,expires INTEGER);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS media_files(id TEXT PRIMARY KEY,course_id TEXT NOT NULL,kind TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS shorts(id TEXT PRIMARY KEY,course_id TEXT NOT NULL,title TEXT NOT NULL,script TEXT NOT NULL,sources TEXT NOT NULL,url TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'draft',created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS shorts_course_status ON shorts(course_id,status);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS platform_announcements(id TEXT PRIMARY KEY,title TEXT NOT NULL,body TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS issue_reports(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,description TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'open',created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS line_codes (user_id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS line_links (line_id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE, course_id TEXT);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS line_receipts (id TEXT PRIMARY KEY, reply TEXT NOT NULL, created INTEGER NOT NULL);
