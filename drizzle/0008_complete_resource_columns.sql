-- The transaction hash was only in unjournaled SQL files. The thumbnail
-- migration's original timestamp can also be skipped on an existing database.
ALTER TABLE "resources"
  ADD COLUMN IF NOT EXISTS "onchain_tx_hash" text,
  ADD COLUMN IF NOT EXISTS "thumbnail_path" text;
