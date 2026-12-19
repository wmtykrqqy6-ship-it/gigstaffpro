-- Venue layout files (Dylan, 2026-12-18): "is there a way to add files to
-- each team? i have alot of venues that want to give us a layout."
-- Dylan picked: attach to the VENUE and reuse it. A file uploaded on one
-- event shows on every party at the same address (same matching as
-- "Drop-off takes": lowercase, punctuation and spacing ignored).
-- See docs/LOGISTICS.md, "Venue files".
--
-- What this does:
-- 1. A PRIVATE Storage bucket 'venue-files' (PDF or photo, up to 20 MB each).
--    Nobody can open a file by guessing its link.
-- 2. Storage rules: only admins (signed in with the 2-step code, is_admin())
--    can upload, open or delete files in that bucket.
-- 3. A table public.venue_files listing each file and the venue (address) it
--    belongs to. Admins only. The setup crew sees the files through the
--    server (api/worker-actions.js 'venueFiles'), which checks they are on a
--    truck that stops at the party and hands out links that expire in an hour.
--
-- Undo (only if needed; delete the bucket's files first in Storage):
--   DROP TABLE IF EXISTS public.venue_files;
--   DROP POLICY IF EXISTS "venue files: admins read" ON storage.objects;
--   DROP POLICY IF EXISTS "venue files: admins upload" ON storage.objects;
--   DROP POLICY IF EXISTS "venue files: admins delete" ON storage.objects;
--   DELETE FROM storage.buckets WHERE id = 'venue-files';

BEGIN;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('venue-files', 'venue-files', false, 20971520,
        ARRAY['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif'])
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "venue files: admins read" ON storage.objects;
CREATE POLICY "venue files: admins read" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'venue-files' AND public.is_admin());

DROP POLICY IF EXISTS "venue files: admins upload" ON storage.objects;
CREATE POLICY "venue files: admins upload" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'venue-files' AND public.is_admin());

DROP POLICY IF EXISTS "venue files: admins delete" ON storage.objects;
CREATE POLICY "venue files: admins delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'venue-files' AND public.is_admin());

CREATE TABLE IF NOT EXISTS public.venue_files (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_key    text NOT NULL CHECK (length(venue_key) > 0),
  address      text,
  file_path    text NOT NULL UNIQUE,
  file_name    text NOT NULL,
  content_type text,
  size_bytes   integer,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS venue_files_venue_key_idx ON public.venue_files (venue_key);

ALTER TABLE public.venue_files ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "venue files: admins read" ON public.venue_files;
CREATE POLICY "venue files: admins read" ON public.venue_files
  FOR SELECT TO authenticated USING (public.is_admin());

DROP POLICY IF EXISTS "venue files: admins add" ON public.venue_files;
CREATE POLICY "venue files: admins add" ON public.venue_files
  FOR INSERT TO authenticated WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "venue files: admins delete" ON public.venue_files;
CREATE POLICY "venue files: admins delete" ON public.venue_files
  FOR DELETE TO authenticated USING (public.is_admin());

REVOKE ALL ON public.venue_files FROM anon;

COMMIT;
