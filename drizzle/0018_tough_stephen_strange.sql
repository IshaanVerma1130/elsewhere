-- Drops the bytea column only once it is empty. On a database that still
-- holds images this is a no-op, never an error: drizzle applies every
-- pending migration in one transaction, so a RAISE here also rolled back
-- 0017 and the storage_key column that scripts/move-images-to-disk.mts
-- needs. That script drops the column itself after moving the bytes.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "book_images" WHERE "bytes" IS NOT NULL) THEN
    ALTER TABLE "book_images" DROP COLUMN "bytes";
  END IF;
END $$;
