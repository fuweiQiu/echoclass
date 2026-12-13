ALTER TABLE courses ADD COLUMN public_demo INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE courses SET public_demo=1 WHERE teacher_id='system';
--> statement-breakpoint
CREATE TABLE account_initial_codes (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  digest TEXT NOT NULL
);
