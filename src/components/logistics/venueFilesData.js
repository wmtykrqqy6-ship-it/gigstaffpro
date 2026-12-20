// Venue layout files: Supabase calls for admins (RLS + Storage rules allow
// admins only). Rules: docs/LOGISTICS.md, "Venue files".
import { supabase } from '../../supabaseClient';
import { VENUE_FILES_BUCKET, venueKey, venueFileError, venueFilePath } from '../../utils/venueFiles';

export async function listVenueFiles(address) {
  const key = venueKey(address);
  if (!key) return [];
  const { data, error } = await supabase
    .from('venue_files')
    .select('id, venue_key, address, file_path, file_name, content_type, size_bytes, created_at')
    .eq('venue_key', key)
    .order('created_at');
  if (error) throw error;
  return data || [];
}

export async function uploadVenueFile(address, file) {
  const problem = venueFileError(file);
  if (problem) throw new Error(problem);
  const key = venueKey(address);
  const path = venueFilePath(key, file.name);
  const { error: upError } = await supabase.storage.from(VENUE_FILES_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  if (upError) throw upError;
  const { data, error } = await supabase
    .from('venue_files')
    .insert([{ venue_key: key, address: String(address).trim(), file_path: path, file_name: file.name, content_type: file.type, size_bytes: file.size }])
    .select('id, venue_key, address, file_path, file_name, content_type, size_bytes, created_at')
    .single();
  if (error) {
    await supabase.storage.from(VENUE_FILES_BUCKET).remove([path]); // don't leave an unlisted file behind
    throw error;
  }
  return data;
}

export async function deleteVenueFile(row) {
  const { error } = await supabase.storage.from(VENUE_FILES_BUCKET).remove([row.file_path]);
  if (error) throw error;
  const { error: rowError } = await supabase.from('venue_files').delete().eq('id', row.id);
  if (rowError) throw rowError;
}

// A link that works for an hour.
export async function venueFileUrl(row) {
  const { data, error } = await supabase.storage.from(VENUE_FILES_BUCKET).createSignedUrl(row.file_path, 3600);
  if (error) throw error;
  return data.signedUrl;
}
