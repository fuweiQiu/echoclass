CREATE TABLE segment_embeddings (
  segment_id TEXT NOT NULL REFERENCES segments(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  vector TEXT NOT NULL,
  PRIMARY KEY(segment_id,model)
);
--> statement-breakpoint
CREATE TRIGGER segment_embeddings_delete AFTER DELETE ON segments
BEGIN
  DELETE FROM segment_embeddings WHERE segment_id=OLD.id;
END;
--> statement-breakpoint
CREATE TRIGGER segment_embeddings_invalidate AFTER UPDATE OF text ON segments
WHEN OLD.text<>NEW.text
BEGIN
  DELETE FROM segment_embeddings WHERE segment_id=OLD.id;
END;
