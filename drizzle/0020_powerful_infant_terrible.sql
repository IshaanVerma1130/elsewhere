-- 0019 marked every book with audio as device-home; that assumed no
-- rendition had a storage_key (true on dev, 0 of 1233, and production was
-- not yet deployed on 2026-09-24). A deployment that ever stored audio
-- server-side needs size_bytes backfilled and those books homed 'cloud'
-- before enabling cloud storage.
CREATE INDEX "renditions_reservation_idx" ON "audio_renditions" USING btree ("reservation_id") WHERE "audio_renditions"."reservation_id" is not null;