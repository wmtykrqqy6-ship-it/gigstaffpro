import React, { useEffect, useRef, useState } from 'react';
import { Paperclip, FileText, Image as ImageIcon, Trash2, Upload } from 'lucide-react';
import { useToast } from '../ui/Toast';
import { hasVenueAddress, isImageFile, venueKey, VENUE_FILE_ACCEPT, venueFileError } from '../../utils/venueFiles';
import { listVenueFiles, uploadVenueFile, deleteVenueFile, venueFileUrl } from './venueFilesData';
import { isMissingSchemaError } from './logisticsData';

// Venue layout files (admins): the files for this address, shared by every
// party at the same venue. docs/LOGISTICS.md, "Venue files".
// readOnly: just the list with open links (load sheet).
export default function VenueFiles({ address, readOnly = false, className = '' }) {
  const notify = useToast();
  const [files, setFiles] = useState(null); // null = loading / not available
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  const key = venueKey(address);
  const usable = hasVenueAddress(address);

  useEffect(() => {
    if (!usable) { setFiles(null); return undefined; }
    let cancelled = false;
    // Wait for typing to settle before looking the venue up.
    const timer = setTimeout(() => {
      listVenueFiles(address)
        .then(rows => { if (!cancelled) setFiles(rows); })
        .catch(err => {
          if (!cancelled) setFiles(null);
          if (!isMissingSchemaError(err) && err?.code !== '42501') console.error('venue files load failed:', err?.message || err);
        });
    }, 600);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [key, usable]);

  if (!usable || files === null) return null;
  if (readOnly && files.length === 0) return null;

  const open = async (row) => {
    const tab = window.open('', '_blank'); // open now so the browser doesn't block it
    try {
      const url = await venueFileUrl(row);
      if (tab) tab.location.href = url; else window.location.href = url;
    } catch (err) {
      if (tab) tab.close();
      notify(`Couldn't open ${row.file_name}: ${err?.message || err}`, 'error');
    }
  };

  const add = async (picked) => {
    const list = Array.from(picked || []);
    if (!list.length) return;
    setBusy(true);
    const added = [];
    for (const file of list) {
      const problem = venueFileError(file);
      if (problem) { notify(problem, 'error'); continue; }
      try {
        added.push(await uploadVenueFile(address, file));
      } catch (err) {
        notify(`Couldn't add ${file.name}: ${err?.message || err}`, 'error');
      }
    }
    if (added.length) {
      setFiles(f => [...(f || []), ...added]);
      notify(added.length === 1 ? 'File added to this venue' : `${added.length} files added to this venue`, 'success');
    }
    setBusy(false);
    if (inputRef.current) inputRef.current.value = '';
  };

  const remove = async (row) => {
    if (!window.confirm(`Remove ${row.file_name} from this venue? Every party at this address loses it.`)) return;
    try {
      await deleteVenueFile(row);
      setFiles(f => f.filter(x => x.id !== row.id));
    } catch (err) {
      notify(`Couldn't remove ${row.file_name}: ${err?.message || err}`, 'error');
    }
  };

  return (
    <div className={className}>
      <div className="flex items-center gap-1.5 text-sm font-medium text-gray-700">
        <Paperclip size={14} /> Venue files {files.length > 0 && <span className="text-gray-400 font-normal">({files.length})</span>}
      </div>
      {files.length > 0 && (
        <ul className="mt-1 space-y-1">
          {files.map(row => (
            <li key={row.id} className="flex items-center gap-2 text-sm">
              {isImageFile(row.content_type) ? <ImageIcon size={14} className="text-gray-400 flex-shrink-0" /> : <FileText size={14} className="text-gray-400 flex-shrink-0" />}
              <button type="button" onClick={() => open(row)} className="text-blue-700 hover:underline truncate text-left print:text-gray-900">{row.file_name}</button>
              {!readOnly && (
                <button type="button" onClick={() => remove(row)} title="Remove" className="text-gray-400 hover:text-red-600 print:hidden"><Trash2 size={13} /></button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && (
        <div className="mt-1">
          <input ref={inputRef} type="file" multiple accept={VENUE_FILE_ACCEPT} className="hidden" onChange={e => add(e.target.files)} />
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-1.5 text-sm px-3 py-1.5 border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            <Upload size={14} /> {busy ? 'Adding…' : 'Add layout or file'}
          </button>
          <p className="text-xs text-gray-500 mt-1">
            PDFs or photos, up to 20 MB. Saved to this venue's address, so every party here shows them, and the setup crew sees them on their route.
          </p>
        </div>
      )}
    </div>
  );
}
