ALTER TABLE questions ADD COLUMN answer_meta TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE qa_turns ADD COLUMN error_code TEXT;
--> statement-breakpoint
ALTER TABLE question_usage ADD COLUMN metered INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
CREATE TABLE ai_token_usage (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,tokens INTEGER NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
--> statement-breakpoint
CREATE INDEX ai_token_usage_date ON ai_token_usage(created_at,user_id);
--> statement-breakpoint
ALTER TABLE faq_cache ADD COLUMN signature TEXT;
--> statement-breakpoint
ALTER TABLE faq_cache ADD COLUMN embedding TEXT;
--> statement-breakpoint
ALTER TABLE faq_cache ADD COLUMN hits INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE faq_cache ADD COLUMN last_hit TEXT;
--> statement-breakpoint
DELETE FROM faq_cache;

