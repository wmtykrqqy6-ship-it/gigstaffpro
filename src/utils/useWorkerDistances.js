import { useEffect, useState } from 'react';
import { supabase } from '../supabaseClient';
import { loadWorkerMiles } from './workerDistances';

// Miles from each worker's home to the event, loaded only while `enabled`
// (the "Sort by proximity" box is ticked). See src/utils/workerDistances.js.
export function useWorkerDistances(enabled, workers, destination) {
  const [distances, setDistances] = useState({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!enabled || !destination) return undefined;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const { data } = await supabase.auth.getSession();
        const token = data?.session?.access_token;
        if (!token) throw new Error('Please log in again.');
        const miles = await loadWorkerMiles({ workers, destination, token });
        if (!cancelled) setDistances(miles);
      } catch (err) {
        if (!cancelled) setError(err.message || 'Could not look up distances');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // Re-run when the box is ticked, the event address changes, or the worker list changes size.
  }, [enabled, destination, workers?.length]);

  return { distances, loading, error };
}
