import React, { useEffect, useState } from 'react';
import { Paperclip, FileText, Image as ImageIcon } from 'lucide-react';
import { workerFetch } from '../../utils/workerApi';
import { isImageFile } from '../../utils/venueFiles';

// Venue layout files on the crew route: links from the server, which checks
// the worker is on a truck stopping at this party. docs/LOGISTICS.md, "Venue files".
export default function CrewVenueFiles({ eventId, workerId, className = '' }) {
  const [files, setFiles] = useState([]);

  useEffect(() => {
    if (!eventId || !workerId) return undefined;
    let cancelled = false;
    workerFetch({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'venueFiles', workerId, eventId })
    })
      .then(r => (r.ok ? r.json() : null))
      .then(body => { if (!cancelled && body?.ok) setFiles(body.files || []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [eventId, workerId]);

  if (!files.length) return null;
  return (
    <div className={`text-sm bg-gray-50 rounded p-2 ${className}`}>
      <div className="flex items-center gap-1 font-medium text-gray-700"><Paperclip size={14} /> Venue layout</div>
      {files.map(f => (
        <a key={f.id} href={f.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-blue-700 hover:underline mt-0.5">
          {isImageFile(f.type) ? <ImageIcon size={14} className="flex-shrink-0" /> : <FileText size={14} className="flex-shrink-0" />}
          <span className="truncate">{f.name}</span>
        </a>
      ))}
    </div>
  );
}
