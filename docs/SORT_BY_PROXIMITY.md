# Sort by proximity (Assign Workers and Invite Workers)

Dylan (2026-12-10): "I like to try and book people near where they live", so
both staffing screens can list the workers closest to the event first.

- **What distance:** driving miles from the worker's own home address
  (`workers.address`, set on their profile) to the event's address. Not the
  worker's market or warehouse.
- **Where:** the "Sort by proximity" box in Assign Workers (with the
  existing "Max miles" filter) and in Invite Workers (Invite tab). Ticked,
  the list sorts closest first, then by the usual order (rank and
  reliability in Assign; reliability in Invite), and each worker shows "N mi".
- **No address:** workers with no home address, or one Google can't route,
  show no miles and sort last. "Max miles" never hides them.
- **Lookups:** `POST /api/get-distance` with `{ origins, destination }`
  (admins only, up to 25 addresses per call, Google Distance Matrix). Code:
  `api/_lib/distanceMatrix.js`, `src/utils/workerDistances.js`,
  `src/utils/useWorkerDistances.js`.
- **Cost:** each worker-to-event distance is looked up once and remembered
  in that browser for 90 days, so only the first time you sort for an event
  costs anything (about one Google element per worker with an address).
