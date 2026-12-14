export const baseSchema = `
CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE COLLATE NOCASE,name TEXT NOT NULL,role TEXT NOT NULL,password TEXT NOT NULL,disabled INTEGER NOT NULL DEFAULT 0);
CREATE TABLE courses(id TEXT PRIMARY KEY,title TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',teacher_id TEXT NOT NULL,published INTEGER NOT NULL DEFAULT 0);
CREATE TABLE enrollments(user_id TEXT NOT NULL,course_id TEXT NOT NULL,PRIMARY KEY(user_id,course_id));
CREATE TABLE videos(id TEXT PRIMARY KEY,course_id TEXT NOT NULL,title TEXT NOT NULL,url TEXT NOT NULL);
CREATE TABLE segments(id TEXT PRIMARY KEY,video_id TEXT NOT NULL,start REAL NOT NULL,end REAL NOT NULL,text TEXT NOT NULL);
CREATE INDEX segment_video ON segments(video_id);
CREATE INDEX video_course ON videos(course_id);
CREATE TABLE questions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,course_id TEXT NOT NULL,question TEXT NOT NULL,answer TEXT NOT NULL,sources TEXT NOT NULL DEFAULT '[]',created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX question_owner ON questions(user_id,course_id,created_at);
CREATE TABLE progress(user_id TEXT NOT NULL,video_id TEXT NOT NULL,PRIMARY KEY(user_id,video_id));
CREATE TABLE sessions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE auth_limits(bucket TEXT PRIMARY KEY,attempts INTEGER,expires INTEGER);
`;

