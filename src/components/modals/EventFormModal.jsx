import React, { useState, useEffect } from 'react';
import { X, Upload } from 'lucide-react';
import { supabase } from '../../supabaseClient';
import { findClientByName, newClientFromEvent } from '../../utils/clientMatch';
import { dropUnchangedClientFields } from '../../utils/eventClientDetails';
import { logClientAccess } from '../../utils/clientAccessLog';
import { fetchAllRows } from '../../utils/clientRecords';
import { getPositionKey } from '../../utils/positionHelpers';
import { SUCCESS_MESSAGES, ERROR_MESSAGES, STATUS } from '../../constants';
import AddressAutocomplete from '../AddressAutocomplete';
import EventDeliveryTimes from '../logistics/EventDeliveryTimes';
import { eventPositionOptions } from '../../utils/logistics/dispatch';
import MeetingPointMap from '../MeetingPointMap';
import { coordsFromMapsUrl, pinUrl } from '../../utils/meetingPoint';
import QuarterHourInput from '../ui/QuarterHourInput';
import { roundToQuarterHour } from '../../utils/dateHelpers';
import { useToast } from '../ui/Toast';
import { computeLocalPriorityUntil, localPriorityActive, localPriorityTimeLeft, nearestLocationId, LOCAL_PRIORITY_HOURS } from '../../utils/localPriority';
import { DEFAULT_STANDBY_LIMIT, standbyLimit } from '../../utils/eventFull';
import { setupWindowError } from '../../utils/setupTime';

// Shared by AddEventModal.jsx and EditEventModal.jsx (both now thin wrappers
// around this) -- create vs. edit mode is determined entirely by whether
// `event` is null. The two modals used to be ~90% duplicated copies; every
// mode-specific difference below is intentional and commented, not an
// oversight.
export default function EventFormModal({
  open,
  event = null,
  positions,
  workers = [],
  warehouses = [],
  // Create mode only: values to prefill (e.g. from a Goodshuffle pull sheet
  // import), and a callback given the new event's id right after insert.
  initialData = null,
  onCreated,
  // Create mode only: offer "Upload Goodshuffle pull sheet", which closes
  // this blank form and opens the pull sheet import instead.
  onImportPullSheet,
  onClose,
  onSuccess
}) {
  const isEdit = !!event;
  const notify = useToast();
  const [formData, setFormData] = useState({
    name: '',
    client: '',
    client_contact: '',
    date: '',
    time: '',
    end_time: '',
    setup_start: '',
    setup_end: '',
    dropoff_difficulty: '',
    venue: '',
    room: '',
    address: '',
    positions: [],
    dress_code: '',
    parking: '',
    notes: '',
    status: STATUS.EVENT.CONFIRMED,
    host_worker_id: null,
    location_id: null,
    client_id: null,
    invite_only: false,
    staffing_mode: 'approval',
    standby_limit: DEFAULT_STANDBY_LIMIT,
    marked_full: false,
    flat_pay_amount: '',
    meeting_point_description: '',
    meeting_point_url: '',
    meeting_point_lat: null,
    meeting_point_lng: null
  });
  const [saving, setSaving] = useState(false);
  // Tracks whether the admin has directly edited End Time this session --
  // once true, changing Start Time stops overwriting it. Lets Start Time
  // keep auto-filling a sensible End Time (most events run 3 hours) without
  // clobbering a value the admin deliberately chose.
  const [endTimeManuallySet, setEndTimeManuallySet] = useState(false);
  const [locations, setLocations] = useState([]);
  // Local crew first (create mode): new events open only to workers whose
  // primary market is the event's for LOCAL_PRIORITY_HOURS. See
  // docs/LOCAL_PRIORITY.md.
  const [localFirst, setLocalFirst] = useState(true);
  // Create mode: the market is auto-picked as the nearest one to the address
  // until the admin chooses one themselves.
  const [locationManuallySet, setLocationManuallySet] = useState(false);
  const [autoPickedLocation, setAutoPickedLocation] = useState(false);
  // Edit mode: set once the admin presses "Open to everyone now".
  const [releasedNow, setReleasedNow] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [venues, setVenues] = useState([]);
  const [clients, setClients] = useState([]);
  const [clientSuggestions, setClientSuggestions] = useState([]);
  const [showClientSuggestions, setShowClientSuggestions] = useState(false);
  const [showSaveVenuePrompt, setShowSaveVenuePrompt] = useState(false);
  const [saveVenueForm, setSaveVenueForm] = useState({ contact_name: '', phone: '', email: '', parking: '', notes: '' });
  const [savingVenue, setSavingVenue] = useState(false);
  const [venueSaved, setVenueSaved] = useState(false);
  const [showVenueSuggestions, setShowVenueSuggestions] = useState(false);

  // Load active locations/venues/clients fresh every time the modal opens.
  // Both modals used to do this, but EditEventModal's version had no `open`
  // dependency and fetched only once, ever, on the app's initial mount
  // (both modals are rendered unconditionally in App.jsx, just toggled via
  // `open`, so it never re-ran) -- a venue or client added mid-session
  // would show up when creating a new event but not when editing one,
  // until a full page reload. Standardized on the create modal's
  // refetch-on-open behavior for both, since it's strictly fresher data at
  // the cost of one extra read per open.
  useEffect(() => {
    if (!open) return;
    supabase
      .from('locations')
      .select('id, name, city, state, address')
      .eq('is_active', true)
      .order('name')
      .then(({ data }) => {
        setLocations(data || []);
        // Auto-select the only market when creating a new event. Not done
        // in edit mode -- location_id there always comes from the event
        // itself (including a genuine null), and auto-selecting could
        // silently overwrite that.
        if (!isEdit && data && data.length === 1) {
          setFormData(f => ({ ...f, location_id: data[0].id }));
        }
      });
    supabase
      .from('venues')
      .select('*')
      .eq('is_active', true)
      .order('name')
      .then(({ data }) => setVenues(data || []));
    // All pages: the list passes Supabase's 1,000-row limit after the
    // Goodshuffle import.
    fetchAllRows(() => supabase
      .from('clients')
      .select('id, name, company, phone, email')
      .eq('is_active', true)
      .order('name')
      .order('id'))
      .then(({ data }) => {
        setClients(data || []);
        if (data?.length) {
          logClientAccess(supabase, {
            action: 'view',
            recordType: 'clients',
            recordIds: data.map(c => c.id),
            where: 'event_form'
          });
        }
      });
  }, [open, isEdit]);

  // Create mode only: apply prefill values when the modal opens with them.
  useEffect(() => {
    if (!open || isEdit || !initialData) return;
    setFormData(f => ({ ...f, ...initialData }));
    setEndTimeManuallySet(!!initialData.end_time);
  }, [open, isEdit, initialData]);

  // Edit mode only: populate the form whenever the event to edit changes.
  useEffect(() => {
    if (!event) return;

    // Extract just the date part (YYYY-MM-DD) for the date input
    const dateOnly = event.date ? event.date.split('T')[0] : '';

    // Migrate old position format to new if needed
    const migratedPositions = (event.positions || []).map(pos => {
      if (typeof pos === 'object' && pos.key) {
        // Already new format with key
        return pos;
      } else if (typeof pos === 'object' && pos.name) {
        // Old format with {name, count} - convert to {key, count}
        return {
          key: getPositionKey(pos.name),
          count: pos.count
        };
      } else if (typeof pos === 'string') {
        // Very old format (just string) - convert to {key, count}
        return {
          key: getPositionKey(pos),
          count: 1
        };
      }
      return pos;
    });

    setFormData({
      name: event.name || '',
      client: event.client || '',
      client_contact: event.client_contact || '',
      date: dateOnly,
      // Rounded to the picker's 15-minute steps, so what's shown is what's saved.
      time: roundToQuarterHour((event.time || '').slice(0, 5)),
      end_time: roundToQuarterHour((event.end_time || '').slice(0, 5)),
      setup_start: roundToQuarterHour((event.setup_start || '').slice(0, 5)),
      setup_end: roundToQuarterHour((event.setup_end || '').slice(0, 5)),
      dropoff_difficulty: event.dropoff_difficulty || '',
      venue: event.venue || '',
      room: event.room || '',
      address: event.address || '',
      positions: migratedPositions,
      dress_code: event.dress_code || '',
      parking: event.parking || '',
      notes: event.notes || '',
      status: event.status || STATUS.EVENT.CONFIRMED,
      host_worker_id: event.host_worker_id || null,
      location_id: event.location_id || null,
      client_id: event.client_id || null,
      invite_only: event.invite_only || false,
      staffing_mode: event.staffing_mode === 'first-come' ? 'first-come' : 'approval',
      standby_limit: standbyLimit(event),
      marked_full: !!event.marked_full,
      flat_pay_amount: event.flat_pay_amount != null ? String(event.flat_pay_amount) : '',
      meeting_point_description: event.meeting_point_description || '',
      meeting_point_url: event.meeting_point_url || '',
      meeting_point_lat: event.meeting_point_lat || null,
      meeting_point_lng: event.meeting_point_lng || null
    });
    setEndTimeManuallySet(false);
    setReleasedNow(false);
  }, [event]);

  // Create mode: start each new event with local-first on and the market
  // free to auto-pick, even if the form was last closed with the X.
  useEffect(() => {
    if (!open || isEdit) return;
    setLocalFirst(true);
    setLocationManuallySet(!!initialData?.location_id);
    setAutoPickedLocation(false);
  }, [open, isEdit, initialData]);

  // Set or clear the meeting-point pin. Moving it here also clears the
  // "Set by <worker>" line (when that optional column exists on the event).
  const setMeetingPin = (coords, url) => {
    setFormData(f => {
      const next = {
        ...f,
        meeting_point_lat: coords ? coords.lat : null,
        meeting_point_lng: coords ? coords.lng : null,
        meeting_point_url: coords ? (url ?? pinUrl(coords.lat, coords.lng)) : ''
      };
      if (event && 'meeting_point_set_by_name' in event) {
        next.meeting_point_set_by_name = null;
        next.meeting_point_set_at = null;
      }
      return next;
    });
  };

  const handleClientInput = (val) => {
    setFormData(f => ({ ...f, client: val, client_id: null }));
    if (val.length >= 1) {
      const matches = clients.filter(c =>
        c.name.toLowerCase().includes(val.toLowerCase()) ||
        c.company?.toLowerCase().includes(val.toLowerCase())
      );
      setClientSuggestions(matches);
      setShowClientSuggestions(matches.length > 0);
    } else {
      setShowClientSuggestions(false);
    }
  };

  const selectClient = (client) => {
    setFormData(f => ({
      ...f,
      client: client.name,
      client_id: client.id,
      client_contact: client.phone || client.email || f.client_contact
    }));
    setShowClientSuggestions(false);
  };

  // Create mode: pick the market nearest the event address (the event's
  // "home warehouse"), unless the admin has chosen one. Debounced so typing
  // an address doesn't fire a lookup per keystroke.
  // Must stay above the early return below: hooks run on every render.
  useEffect(() => {
    if (!open || isEdit || locationManuallySet) return;
    const address = (formData.address || '').trim();
    const candidates = locations.filter(l => l.address);
    if (address.length < 8 || locations.length < 2 || candidates.length === 0) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const distances = await Promise.all(candidates.map(loc =>
        fetch(`/api/get-distance?origin=${encodeURIComponent(loc.address)}&destination=${encodeURIComponent(address)}`)
          .then(r => r.json())
          .then(d => ({ id: loc.id, miles: d.miles }))
          .catch(() => ({ id: loc.id, miles: null }))
      ));
      const nearest = nearestLocationId(distances);
      if (!cancelled && nearest) {
        setFormData(f => ({ ...f, location_id: nearest }));
        setAutoPickedLocation(true);
      }
    }, 800);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [open, isEdit, locationManuallySet, formData.address, locations]);

  if (!open || (isEdit && !event)) return null;

  // Crew roles (Set Up Driver, Set Up, Warehouse) are staffed on the
  // Logistics page, so they're not offered here.
  const positionOptions = eventPositionOptions(positions, formData.positions);

  const updatePositionCount = (positionKey, count) => {
    setFormData(prev => {
      const existing = prev.positions.find(p => p.key === positionKey);
      if (count === 0 || count === '') {
        return {
          ...prev,
          positions: prev.positions.filter(p => p.key !== positionKey)
        };
      }
      if (existing) {
        return {
          ...prev,
          positions: prev.positions.map(p =>
            p.key === positionKey ? { key: positionKey, count: parseInt(count, 10) } : p
          )
        };
      }
      return {
        ...prev,
        positions: [...prev.positions, { key: positionKey, count: parseInt(count, 10) }]
      };
    });
  };

  const getPositionCount = (positionKey) => {
    const found = formData.positions.find(p => p.key === positionKey);
    return found ? found.count : 0;
  };

  const addHoursToTime = (timeStr, hours) => {
    if (!timeStr) return '';
    const [h, m] = timeStr.split(':').map(Number);
    const total = ((h * 60 + m + hours * 60) % 1440 + 1440) % 1440;
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  };

  // Times come from QuarterHourInput, so they're already on a quarter hour.
  const handleStartTimeChange = (rawValue) => {
    setFormData(f => {
      const shouldAutoFillEnd = !endTimeManuallySet && (!isEdit || !f.end_time);
      return {
        ...f,
        time: rawValue,
        end_time: shouldAutoFillEnd && rawValue ? addHoursToTime(rawValue, 3) : f.end_time
      };
    });
  };

  const handleEndTimeChange = (rawValue) => {
    setEndTimeManuallySet(true);
    setFormData(f => ({ ...f, end_time: rawValue }));
  };

  // Edit mode: end the local-first window now. Saved straight away (not on
  // "Save"), then emails everyone else whose rank window is open.
  const releaseLocalPriority = async () => {
    if (!event?.id) return;
    setReleasing(true);
    try {
      const { error } = await supabase
        .from('events')
        .update({ local_priority_until: new Date().toISOString() })
        .eq('id', event.id);
      if (error) throw error;
      setReleasedNow(true);
      fetch('/api/send-availability-notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ catchup: true, event_id: event.id })
      }).catch(() => {});
      notify('Opened to everyone');
      if (onSuccess) onSuccess();
    } catch (err) {
      notify('Could not open the event: ' + err.message);
    } finally {
      setReleasing(false);
    }
  };

  // Auto-assign nearest warehouse by distance
  const assignNearestWarehouse = async (address) => {
    if (!address || warehouses.length === 0) return null;
    if (warehouses.length === 1) return warehouses[0].id;
    try {
      const results = await Promise.all(
        warehouses.map(wh =>
          fetch(`/api/get-distance?origin=${encodeURIComponent(wh.address)}&destination=${encodeURIComponent(address)}`)
            .then(r => r.json())
            .then(d => ({ id: wh.id, miles: d.miles ?? Infinity }))
            .catch(() => ({ id: wh.id, miles: Infinity }))
        )
      );
      results.sort((a, b) => a.miles - b.miles);
      return results[0].id;
    } catch {
      return warehouses.find(w => w.is_primary)?.id || warehouses[0]?.id || null;
    }
  };

  // Link the typed client to Settings -> Clients: an existing client with the
  // same name, or a new one. Best-effort -- if it fails the event still saves
  // with the client name as text, like before.
  const resolveClientId = async () => {
    if (formData.client_id) return formData.client_id;
    const name = String(formData.client || '').trim();
    if (!name) return null;
    try {
      const { data: all, error: listError } = await fetchAllRows(() => supabase.from('clients').select('id, name').order('id'));
      if (listError) throw listError;
      const existing = findClientByName(all || [], name);
      if (existing) return existing.id;
      const { data: created, error } = await supabase
        .from('clients')
        .insert([newClientFromEvent(formData)])
        .select('id')
        .single();
      if (error) throw error;
      return created?.id || null;
    } catch (err) {
      console.error('Could not add client to the client list:', err.message);
      return null;
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    // The event has already been inserted/updated once we're waiting on the
    // save-venue prompt below -- the rest of this (still-mounted, still-
    // interactive) form must not be able to trigger a second insert while
    // that prompt is up, which would create a duplicate event.
    if (showSaveVenuePrompt) return;

    if (formData.positions.length === 0) {
      notify('Please specify at least one staff position needed');
      return;
    }
    const setupError = setupWindowError(formData.setup_start, formData.setup_end);
    if (setupError) {
      notify(setupError);
      return;
    }

    setSaving(true);
    try {
      const warehouseId = await assignNearestWarehouse(formData.address);
      const clientId = await resolveClientId();
      const saveData = {
        ...formData,
        client_id: clientId,
        warehouse_id: warehouseId,
        flat_pay_amount: formData.flat_pay_amount === '' ? null : parseFloat(formData.flat_pay_amount),
        standby_limit: standbyLimit(formData),
        setup_start: formData.setup_start || null,
        setup_end: formData.setup_end || null,
        dropoff_difficulty: formData.dropoff_difficulty || null,
      };

      let insertedId = null;
      if (isEdit) {
        // Only send client details the admin changed (see eventClientDetails.js).
        const { error } = await supabase
          .from('events')
          .update(dropUnchangedClientFields(saveData, event))
          .eq('id', event.id);
        if (error) throw error;
      } else {
        // Local crew first: only when the event has a market to be local to,
        // and not for invite-only events (hidden from self-booking anyway).
        if (localFirst && saveData.location_id && !saveData.invite_only) {
          const until = computeLocalPriorityUntil(saveData.date);
          if (until) saveData.local_priority_until = until.toISOString();
        }
        const { data: inserted, error } = await supabase.from('events').insert([saveData]).select('id').single();
        if (error) throw error;
        insertedId = inserted?.id || null;
        if (insertedId && onCreated) await onCreated(insertedId);
      }

      // Create-only: best-effort, notify workers of ranks whose access
      // window is already open the moment this event exists, instead of
      // waiting for the next hourly cron tick. The cron's normal mode only
      // fires on the exact day a rank's window opens, so a rank whose
      // window opened before this event was even created would otherwise
      // never be notified.
      if (insertedId) {
        fetch('/api/send-availability-notifications', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ catchup: true, event_id: insertedId })
        }).catch(() => {});
      }

      // Check if venue is already in the library
      const venueName = formData.venue?.trim();
      const alreadySaved = venues.some(v => v.name.toLowerCase() === venueName?.toLowerCase());
      if (venueName && !alreadySaved) {
        setSaveVenueForm({ contact_name: '', phone: '', email: '', parking: formData.parking || '', notes: '' });
        setShowSaveVenuePrompt(true);
        setVenueSaved(false);
        setSaving(false);
        return; // Don't close yet — let user respond to prompt
      }

      notify(SUCCESS_MESSAGES.EVENT_SAVED);
      closeAndReset();
    } catch (error) {
      notify((isEdit ? ERROR_MESSAGES.DATA.UPDATE_FAILED : ERROR_MESSAGES.DATA.SAVE_FAILED) + ': ' + error.message);
    } finally {
      setSaving(false);
    }
  };

  const closeAndReset = () => {
    setFormData({
      name: '', client: '', client_contact: '', date: '', time: '', end_time: '',
      setup_start: '', setup_end: '', dropoff_difficulty: '', venue: '', room: '', address: '', positions: [], dress_code: '', parking: '',
      notes: '', status: STATUS.EVENT.CONFIRMED, host_worker_id: null, location_id: null,
      client_id: null, invite_only: false, staffing_mode: 'approval', standby_limit: DEFAULT_STANDBY_LIMIT, marked_full: false, flat_pay_amount: '',
      meeting_point_description: '', meeting_point_url: '', meeting_point_lat: null, meeting_point_lng: null
    });
    setShowSaveVenuePrompt(false);
    setSaveVenueForm({ contact_name: '', phone: '', email: '', parking: '', notes: '' });
    setVenueSaved(false);
    setEndTimeManuallySet(false);
    setLocalFirst(true);
    setLocationManuallySet(false);
    setAutoPickedLocation(false);
    setReleasedNow(false);
    if (onSuccess) onSuccess();
    onClose();
  };

  const handleSaveVenueToLibrary = async () => {
    setSavingVenue(true);
    try {
      const { error } = await supabase.from('venues').insert([{
        name: formData.venue.trim(),
        address: formData.address?.trim() || null,
        contact_name: saveVenueForm.contact_name?.trim() || null,
        phone: saveVenueForm.phone?.trim() || null,
        email: saveVenueForm.email?.trim() || null,
        parking: saveVenueForm.parking?.trim() || null,
        notes: saveVenueForm.notes?.trim() || null,
        is_active: true
      }]);
      if (error) throw error;
      setVenueSaved(true);
      setTimeout(() => {
        notify(SUCCESS_MESSAGES.EVENT_SAVED);
        closeAndReset();
      }, 800);
    } catch (err) {
      notify('Venue save failed: ' + err.message);
    } finally {
      setSavingVenue(false);
    }
  };

  const handleClose = () => closeAndReset();

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 z-50 overflow-y-auto">
      <div className="min-h-screen flex items-center justify-center p-4 py-8">
        <div className="bg-white rounded-lg shadow-xl max-w-4xl w-full">
          <div className="p-6 max-h-[85vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-2xl font-bold text-gray-900">{isEdit ? 'Edit Event' : 'Create New Event'}</h3>
              <button
                onClick={handleClose}
                className="text-gray-400 hover:text-gray-600"
              >
                <X size={24} />
              </button>
            </div>

            {/* ── Save Venue Prompt ── */}
            {showSaveVenuePrompt && (
              <div className="mb-6 bg-blue-50 border border-blue-200 rounded-lg p-5">
                <div className="mb-3">
                  <p className="font-semibold text-blue-900 text-base">
                    💾 Save "{formData.venue}" to your venue library?
                  </p>
                  <p className="text-sm text-blue-700 mt-0.5">
                    Address already captured. Add contact details to save time next time.
                  </p>
                </div>
                {!venueSaved ? (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4">
                      <input type="text" placeholder="Contact person name"
                        value={saveVenueForm.contact_name}
                        onChange={e => setSaveVenueForm(f => ({ ...f, contact_name: e.target.value }))}
                        className="px-3 py-2 border border-blue-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-400 focus:border-transparent bg-white"
                      />
                      <input type="text" placeholder="Phone"
                        value={saveVenueForm.phone}
                        onChange={e => setSaveVenueForm(f => ({ ...f, phone: e.target.value }))}
                        className="px-3 py-2 border border-blue-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-400 focus:border-transparent bg-white"
                      />
                      <input type="email" placeholder="Email"
                        value={saveVenueForm.email}
                        onChange={e => setSaveVenueForm(f => ({ ...f, email: e.target.value }))}
                        className="px-3 py-2 border border-blue-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-400 focus:border-transparent bg-white"
                      />
                      <input type="text" placeholder="Parking info"
                        value={saveVenueForm.parking}
                        onChange={e => setSaveVenueForm(f => ({ ...f, parking: e.target.value }))}
                        className="px-3 py-2 border border-blue-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-400 focus:border-transparent bg-white"
                      />
                      <input type="text" placeholder="Notes (optional)"
                        value={saveVenueForm.notes}
                        onChange={e => setSaveVenueForm(f => ({ ...f, notes: e.target.value }))}
                        className="md:col-span-2 px-3 py-2 border border-blue-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-400 focus:border-transparent bg-white"
                      />
                    </div>
                    <div className="flex space-x-3">
                      <button onClick={handleSaveVenueToLibrary} disabled={savingVenue}
                        className="bg-blue-700 hover:bg-blue-800 text-white px-5 py-2 rounded-lg text-sm font-medium disabled:opacity-50"
                      >
                        {savingVenue ? 'Saving...' : 'Save to Library'}
                      </button>
                      <button onClick={() => { notify(SUCCESS_MESSAGES.EVENT_SAVED); closeAndReset(); }}
                        className="px-5 py-2 bg-white border border-blue-300 text-blue-700 rounded-lg text-sm hover:bg-blue-50"
                      >
                        Skip, don't save
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center space-x-2 text-green-700 font-medium">
                    <span>✓ Venue saved to library!</span>
                  </div>
                )}
              </div>
            )}

            {!isEdit && !initialData && onImportPullSheet && (
              <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-gray-50 border border-gray-200 rounded-lg p-3">
                <p className="text-sm text-gray-700">
                  Have a Goodshuffle pull sheet? Upload it to fill in the event, address, staffing and equipment.
                </p>
                <button
                  type="button"
                  onClick={() => { closeAndReset(); onImportPullSheet(); }}
                  className="flex-shrink-0 bg-white border border-gray-300 text-gray-800 px-3 py-2 rounded-lg hover:bg-gray-100 text-sm inline-flex items-center justify-center gap-1.5"
                >
                  <Upload size={15} /> Upload pull sheet
                </button>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-6">
              {/* Event Details */}
              <div>
                <h4 className="text-lg font-semibold text-gray-900 mb-3">Event Details</h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="md:col-span-2">
                    <label className="block text-sm font-medium text-gray-700 mb-1">Event Name *</label>
                    <input
                      type="text"
                      required
                      value={formData.name}
                      onChange={(e) => setFormData({...formData, name: e.target.value})}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
                      placeholder="Annual Corporate Casino Night"
                    />
                  </div>

                  <div className="min-w-0">
                    <label className="block text-sm font-medium text-gray-700 mb-1">Event Date *</label>
                    {/* Border/rounding/focus-ring live on this wrapper, not the
                        input -- iOS Safari's native date/time control can render
                        a hair wider than its box internally, and overflow-hidden
                        alone (previous attempt) clipped the input's own right-side
                        rounded corner right along with that overflow, leaving a
                        flat/"unfinished" edge. Keeping the visible border on a
                        plain div (immune to that WebKit sizing quirk) and letting
                        the borderless input's overflow get silently clipped inside
                        it fixes the corner without depending on the input's own
                        box being pixel-exact. */}
                    <div className="min-w-0 overflow-hidden rounded-lg border border-gray-300 focus-within:ring-2 focus-within:ring-red-500 focus-within:border-transparent">
                      <input
                        type="date"
                        required
                        value={formData.date}
                        onChange={(e) => setFormData({...formData, date: e.target.value})}
                        className="w-full max-w-full min-w-0 box-border px-3 py-2 border-none outline-none focus:ring-0"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 min-w-0">
                    <div className="min-w-0">
                      <label className="block text-sm font-medium text-gray-700 mb-1">Start Time *</label>
                      {/* 15-minute picker (Chrome's native time picker ignores step="900"). */}
                      <QuarterHourInput required value={formData.time} onChange={handleStartTimeChange} />
                    </div>
                    <div className="min-w-0">
                      <label className="block text-sm font-medium text-gray-700 mb-1">End Time</label>
                      <QuarterHourInput value={formData.end_time} onChange={handleEndTimeChange} />
                    </div>
                  </div>

                  {/* Setup time or window for the delivery crew (docs/LOGISTICS.md). */}
                  <div className="md:col-span-2 min-w-0">
                    <label className="block text-sm font-medium text-gray-700 mb-1">Setup Time</label>
                    <div className="flex flex-wrap items-center gap-2">
                      <QuarterHourInput value={formData.setup_start} onChange={(v) => setFormData(f => ({ ...f, setup_start: v }))} />
                      <span className="text-sm text-gray-500">to</span>
                      <QuarterHourInput value={formData.setup_end} onChange={(v) => setFormData(f => ({ ...f, setup_end: v }))} />
                      {(formData.setup_start || formData.setup_end) && (
                        <button
                          type="button"
                          onClick={() => setFormData(f => ({ ...f, setup_start: '', setup_end: '' }))}
                          className="text-xs text-gray-500 hover:text-gray-800 underline"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 mt-1">
                      When the crew can get in and set up. Leave the second time blank for a single setup time. Shows on the Logistics plan and the crew&apos;s route.
                    </p>
                  </div>

                  {/* How long the drop-off takes here, for "Plan this day for me" (docs/LOGISTICS.md). */}
                  <div className="md:col-span-2 min-w-0">
                    <label className="block text-sm font-medium text-gray-700 mb-1">Drop-off takes</label>
                    <select
                      value={formData.dropoff_difficulty}
                      onChange={(e) => setFormData(f => ({ ...f, dropoff_difficulty: e.target.value }))}
                      className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-red-500"
                    >
                      <option value="">Automatic (same as last time at this venue, else by size)</option>
                      <option value="easy">Easy venue (quick drop-off)</option>
                      <option value="normal">Normal</option>
                      <option value="hard">Hard venue (long carry, stairs, loading dock…)</option>
                    </select>
                    <p className="text-xs text-gray-500 mt-1">
                      Used by Logistics &gt; Plan this day for me. Minutes for each level are under Logistics &gt; Trucks. Set it once for a venue and later parties there use it too.
                    </p>
                  </div>
                </div>
              </div>

              {/* Delivery & pickup (edit mode): the Logistics plan's times */}
              {isEdit && event?.id && (
                <EventDeliveryTimes event={event} eventDate={formData.date} workers={workers} />
              )}

              {/* Client Information */}
              <div>
                <h4 className="text-lg font-semibold text-gray-900 mb-3">Client Information</h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="relative">
                    <label className="block text-sm font-medium text-gray-700 mb-1">Client Name *</label>
                    <input
                      type="text"
                      required
                      value={formData.client}
                      onChange={(e) => handleClientInput(e.target.value)}
                      onFocus={() => formData.client.length >= 1 && setShowClientSuggestions(clientSuggestions.length > 0)}
                      onBlur={() => setTimeout(() => setShowClientSuggestions(false), 150)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
                      placeholder="Type to search saved clients..."
                      autoComplete="off"
                    />
                    {formData.client_id && (
                      <span className="absolute right-3 top-9 text-xs text-green-600 font-medium">✓ Linked</span>
                    )}
                    {showClientSuggestions && (
                      <div className="absolute z-50 w-full bg-white border border-gray-200 rounded-lg shadow-lg mt-1 max-h-48 overflow-y-auto">
                        {clientSuggestions.map(c => (
                          <button
                            key={c.id}
                            type="button"
                            onMouseDown={() => selectClient(c)}
                            className="w-full text-left px-3 py-2.5 hover:bg-red-50 border-b border-gray-100 last:border-0"
                          >
                            <p className="text-sm font-medium text-gray-900">{c.name}</p>
                            <p className="text-xs text-gray-500">{[c.company, c.phone || c.email].filter(Boolean).join(' · ')}</p>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Client Contact</label>
                    <input
                      type="text"
                      value={formData.client_contact}
                      onChange={(e) => setFormData({...formData, client_contact: e.target.value})}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
                      placeholder="john@company.com or (555) 123-4567"
                    />
                  </div>
                </div>
              </div>

              {/* Location */}
              <div>
                <h4 className="text-lg font-semibold text-gray-900 mb-3">Location</h4>
                <div className="grid grid-cols-1 gap-4">

                  {/* Market / Region */}
                  {locations.length > 1 && (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Market / Region</label>
                      <select
                        value={formData.location_id || ''}
                        onChange={(e) => {
                          setFormData({...formData, location_id: e.target.value || null});
                          setLocationManuallySet(true);
                          setAutoPickedLocation(false);
                        }}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
                      >
                        <option value="">-- Select a market --</option>
                        {locations.map(loc => (
                          <option key={loc.id} value={loc.id}>
                            {loc.name}{loc.city ? ` — ${loc.city}` : ''}{loc.state ? `, ${loc.state}` : ''}
                          </option>
                        ))}
                      </select>
                      {!isEdit && autoPickedLocation && formData.location_id && (
                        <p className="text-xs text-gray-500 mt-1">Picked the nearest market to the address. Change it if this event belongs to another warehouse.</p>
                      )}
                    </div>
                  )}

                  {/* Saved Venue Picker — inline typeahead on Venue Name field */}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="relative">
                      <label className="block text-sm font-medium text-gray-700 mb-1">Venue Name *</label>
                      <input
                        type="text"
                        required
                        value={formData.venue}
                        onChange={(e) => {
                          setFormData({...formData, venue: e.target.value});
                          setShowVenueSuggestions(true);
                        }}
                        onFocus={() => setShowVenueSuggestions(true)}
                        onBlur={() => setTimeout(() => setShowVenueSuggestions(false), 150)}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
                        placeholder="Grand Hotel"
                        autoComplete="off"
                      />
                      {showVenueSuggestions && venues.length > 0 && (() => {
                        const q = formData.venue.toLowerCase();
                        const matches = venues.filter(v => v.name.toLowerCase().includes(q));
                        if (matches.length === 0) return null;
                        return (
                          <div className="absolute z-50 top-full left-0 right-0 bg-white border border-gray-200 rounded-lg shadow-lg mt-1 max-h-48 overflow-y-auto">
                            {matches.map(v => (
                              <button
                                key={v.id}
                                type="button"
                                onMouseDown={() => {
                                  setFormData(f => ({
                                    ...f,
                                    venue: v.name,
                                    address: v.address || f.address,
                                    parking: v.parking || f.parking,
                                  }));
                                  setShowVenueSuggestions(false);
                                }}
                                className="w-full text-left px-4 py-2.5 hover:bg-red-50 border-b border-gray-100 last:border-0"
                              >
                                <div className="font-medium text-gray-900 text-sm">{v.name}</div>
                                {v.address && <div className="text-xs text-gray-500 mt-0.5">{v.address}</div>}
                              </button>
                            ))}
                          </div>
                        );
                      })()}
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Room/Area</label>
                      <input
                        type="text"
                        value={formData.room}
                        onChange={(e) => setFormData({...formData, room: e.target.value})}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
                        placeholder="Ballroom A"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Full Address</label>
                    <AddressAutocomplete
                      value={formData.address}
                      onChange={(val) => setFormData({...formData, address: val})}
                      placeholder="123 Main St, City, State 12345"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
                    />
                  </div>
                </div>
              </div>

              {/* Staffing Requirements */}
              <div>
                <h4 className="text-lg font-semibold text-gray-900 mb-3">Staffing Requirements *</h4>
                <div className="space-y-3">
                  <p className="text-sm text-gray-600">Specify how many staff needed for each position:</p>
                  {positionOptions.map(position => {
                    const posKey = position.key || position;
                    const posLabel = position.label || position;
                    return (
                      <div key={posKey} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                        <label className="text-sm font-medium text-gray-700">{posLabel}</label>
                        <input
                          type="number"
                          min="0"
                          value={getPositionCount(posKey)}
                          onChange={(e) => updatePositionCount(posKey, e.target.value)}
                          className="w-20 px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
                          placeholder="0"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Additional Details */}
              <div>
                <h4 className="text-lg font-semibold text-gray-900 mb-3">Additional Details</h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Dress Code</label>
                    <input
                      type="text"
                      value={formData.dress_code}
                      onChange={(e) => setFormData({...formData, dress_code: e.target.value})}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
                      placeholder="Black vest, bow tie, white shirt"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Parking Info</label>
                    <input
                      type="text"
                      value={formData.parking}
                      onChange={(e) => setFormData({...formData, parking: e.target.value})}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
                      placeholder="Free parking in rear lot"
                    />
                  </div>
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Notes</label>
                <textarea
                  value={formData.notes}
                  onChange={(e) => setFormData({...formData, notes: e.target.value})}
                  rows="3"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
                  placeholder="Any additional information about the event..."
                />
              </div>

              {/* Meeting Point */}
              <div className="space-y-3 p-4 bg-blue-50 border border-blue-200 rounded-lg">
                <div>
                  <p className="text-sm font-semibold text-blue-900">📍 Meeting Point</p>
                  <p className="text-xs text-blue-600 mt-0.5">For large venues or resorts — set the exact spot where workers should meet. Check-in is measured from this pin (within 0.25 mi). The Host or setup crew can also drop it from their phone on site.</p>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Description</label>
                  <input
                    type="text"
                    value={formData.meeting_point_description}
                    onChange={(e) => setFormData({...formData, meeting_point_description: e.target.value})}
                    placeholder="e.g. Ballroom B entrance, north side of building"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Google Maps Link (optional)</label>
                  <input
                    type="url"
                    value={formData.meeting_point_url}
                    onChange={(e) => {
                      const url = e.target.value;
                      const coords = coordsFromMapsUrl(url);
                      if (coords) {
                        setMeetingPin(coords, url);
                      } else {
                        // Keep a pin dropped on the map; just store the link text.
                        setFormData(f => ({ ...f, meeting_point_url: url }));
                      }
                    }}
                    placeholder="Paste a Google Maps link..."
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm bg-white"
                  />
                  {formData.meeting_point_url && !coordsFromMapsUrl(formData.meeting_point_url) && !formData.meeting_point_lat && (
                    <p className="text-xs text-amber-600 mt-1">⚠ This link doesn't include a location (short share links don't). Drop the pin on the map below instead.</p>
                  )}
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-gray-700">Pin</label>
                    {formData.meeting_point_lat != null && (
                      <button type="button" onClick={() => setMeetingPin(null)} className="text-xs text-red-600 hover:underline">Remove pin</button>
                    )}
                  </div>
                  <MeetingPointMap
                    lat={formData.meeting_point_lat != null ? Number(formData.meeting_point_lat) : null}
                    lng={formData.meeting_point_lng != null ? Number(formData.meeting_point_lng) : null}
                    address={formData.address}
                    onChange={(p) => setMeetingPin(p)}
                  />
                  {formData.meeting_point_lat != null ? (
                    <p className="text-xs text-green-600 mt-1">✓ Pin set — check-in is measured from here.</p>
                  ) : (
                    <p className="text-xs text-amber-600 mt-1">No pin yet — check-ins will be flagged for review until one is set (here, or by the Host / setup crew on site).</p>
                  )}
                </div>
              </div>
              {/* Signup Mode -- one choice covering both stored settings:
                  Invite Only sets invite_only (event hidden from workers'
                  available list; staffing_mode is left as it was, as the old
                  separate toggle did). The other two clear invite_only and set
                  staffing_mode. What gets saved is unchanged. */}
              <div className="p-3 bg-gray-50 rounded-lg border border-gray-200">
                <p className="text-sm font-medium text-gray-800 mb-2">Signup Mode</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {[
                    { id: 'approval', label: 'Approval Required', apply: { invite_only: false, staffing_mode: 'approval' } },
                    { id: 'first-come', label: 'First Come, First Served', apply: { invite_only: false, staffing_mode: 'first-come' } },
                    { id: 'invite', label: 'Invite Only', apply: { invite_only: true } }
                  ].map(opt => {
                    const current = formData.invite_only ? 'invite' : (formData.staffing_mode === 'first-come' ? 'first-come' : 'approval');
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setFormData({ ...formData, ...opt.apply })}
                        className={`px-3 py-2 rounded-lg text-sm font-medium border transition-colors ${
                          current === opt.id
                            ? 'bg-red-900 text-white border-red-900'
                            : 'bg-white text-gray-700 border-gray-300'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-gray-500 mt-2">
                  {formData.invite_only
                    ? 'Workers can only join if an admin assigns or invites them — the event is hidden from everyone else.'
                    : formData.staffing_mode === 'first-come'
                      ? 'Workers who apply for an open spot are instantly confirmed — no admin approval needed.'
                      : 'Workers who apply go on a pending list until an admin approves them.'}
                </p>
              </div>
              {/* Local crew first -- see docs/LOCAL_PRIORITY.md */}
              {!formData.invite_only && (!isEdit ? (
                <div className="p-3 bg-gray-50 rounded-lg border border-gray-200">
                  <label className="flex items-start gap-2 text-sm font-medium text-gray-800">
                    <input
                      type="checkbox"
                      checked={localFirst}
                      onChange={(e) => setLocalFirst(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>Local crew first for {LOCAL_PRIORITY_HOURS} hours</span>
                  </label>
                  <p className="text-xs text-gray-500 mt-1 ml-6">
                    {formData.location_id
                      ? `Only workers whose primary market is ${locations.find(l => l.id === formData.location_id)?.name || 'this market'} can see and sign up at first, then it opens to everyone (never later than the day before the event). You can still invite or assign anyone.`
                      : 'Pick a market above for this to apply.'}
                  </p>
                </div>
              ) : localPriorityActive(event) && !releasedNow ? (
                <div className="p-3 bg-green-50 rounded-lg border border-green-200 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-gray-800">Local crew first · {localPriorityTimeLeft(event)}</p>
                    <p className="text-xs text-gray-600">Only workers whose primary market is this event's can see and sign up right now.</p>
                  </div>
                  <button
                    type="button"
                    onClick={releaseLocalPriority}
                    disabled={releasing}
                    className="px-3 py-2 rounded-lg text-sm font-medium bg-white border border-gray-300 text-gray-800 hover:bg-gray-100 flex-shrink-0 disabled:opacity-50"
                  >
                    {releasing ? 'Opening…' : 'Open to everyone now'}
                  </button>
                </div>
              ) : null)}
              {/* Standby limit + Full switch -- see docs/EVENT_FULL.md */}
              <div className="p-3 bg-gray-50 rounded-lg border border-gray-200">
                <p className="text-sm font-medium text-gray-800 mb-1">Standby &amp; Full</p>
                <div className="flex items-center gap-2">
                  <label htmlFor="standby-limit" className="text-sm text-gray-700">Standby spots</label>
                  <input
                    id="standby-limit"
                    type="number"
                    min="0"
                    step="1"
                    value={formData.standby_limit}
                    onChange={(e) => setFormData({ ...formData, standby_limit: e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value, 10) || 0) })}
                    className="w-20 px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm"
                  />
                </div>
                <p className="text-xs text-gray-500 mt-1">
                  Once every spot is filled and this many workers are on standby, the event disappears for everyone else (and no more "new shift" emails go out). 0 = no standby list.
                </p>
                <label className="flex items-start gap-2 text-sm font-medium text-gray-800 mt-3">
                  <input
                    type="checkbox"
                    checked={!!formData.marked_full}
                    onChange={(e) => setFormData({ ...formData, marked_full: e.target.checked })}
                    className="mt-0.5"
                  />
                  <span>Mark Full now</span>
                </label>
                <p className="text-xs text-gray-500 mt-1 ml-6">
                  Closes the event early: workers who aren't already on it stop seeing it. You can still invite or assign anyone.
                </p>
              </div>
              {/* Flat Event Pay (optional) */}
              <div className="p-3 bg-gray-50 rounded-lg border border-gray-200">
                <p className="text-sm font-medium text-gray-800 mb-1">Flat Event Pay (optional)</p>
                <p className="text-xs text-gray-500 mb-2">
                  Pay every worker this flat amount instead of their position's hourly rate. Travel pay and other adjustments still apply on top. Leave blank to use normal position-specific pay.
                </p>
                <div className="relative w-40">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm">$</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={formData.flat_pay_amount}
                    onChange={(e) => setFormData({...formData, flat_pay_amount: e.target.value})}
                    placeholder="0.00"
                    className="w-full pl-6 pr-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm"
                  />
                </div>
              </div>
              <div className="flex space-x-3 pt-4">
                <button
                  type="submit"
                  disabled={saving || showSaveVenuePrompt}
                  className="flex-1 bg-red-900 text-white px-6 py-3 rounded-lg hover:bg-red-800 font-medium disabled:bg-gray-400 disabled:cursor-not-allowed"
                >
                  {showSaveVenuePrompt ? 'Saved ✓' : saving ? (isEdit ? 'Updating Event...' : 'Creating Event...') : (isEdit ? 'Update Event' : 'Create Event')}
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={saving}
                  className="flex-1 bg-gray-200 text-gray-700 px-6 py-3 rounded-lg hover:bg-gray-300 font-medium disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
