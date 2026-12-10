import React, { useState, useEffect } from 'react';
import { Plus, Edit, Trash2, XCircle, MapPin, Save, ToggleLeft, ToggleRight, DollarSign, ChevronDown, ChevronUp } from 'lucide-react';
import { supabase } from '../../supabaseClient';
import { getPayRateKey } from '../../utils/positionHelpers';
import { useConfirm } from '../ui/ConfirmDialog';
import { useToast } from '../ui/Toast';

// Settings > Places > Locations (markets), each with its own pay rate overrides.

// ── Location Pay Rates Component (embedded in location card) ──
// ── Location Pay Rates (reads/writes location_pay_rates directly) ──
function LocationPayRates({ location, positions, onPayRatesChanged }) {
  const notify = useToast();
  const [rates, setRates] = React.useState({});
  const [loading, setLoading] = React.useState(true);

  const loadRates = async () => {
    setLoading(true);
    const { data: rData } = await supabase
      .from('location_pay_rates')
      .select('*')
      .eq('location_id', location.id);
    const rMap = {};
    (rData || []).forEach(r => { rMap[r.position] = r; });
    setRates(rMap);
    setLoading(false);
  };

  React.useEffect(() => { loadRates(); }, [location.id]);

  const saveRate = async (positionLabel, rate, existingId) => {
    const key = getPayRateKey(positionLabel);
    const numRate = parseFloat(rate);
    if (isNaN(numRate)) return;
    try {
      if (existingId) {
        const { error } = await supabase.from('location_pay_rates').update({ hourly_rate: numRate }).eq('id', existingId);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('location_pay_rates').insert({ location_id: location.id, position: key, hourly_rate: numRate });
        if (error) throw error;
      }
      await loadRates();
      if (onPayRatesChanged) onPayRatesChanged();
    } catch (err) {
      notify('Error saving pay rate: ' + err.message);
    }
  };

  const clearRate = async (existingId) => {
    if (!existingId) return;
    try {
      const { error } = await supabase.from('location_pay_rates').delete().eq('id', existingId);
      if (error) throw error;
      await loadRates();
      if (onPayRatesChanged) onPayRatesChanged();
    } catch (err) {
      notify('Error clearing pay rate: ' + err.message);
    }
  };

  if (loading) return <p className="text-xs text-gray-400 mt-2">Loading...</p>;

  const positionLabels = positions.map(p => p.label || p);

  return (
    <div className="mt-2 grid grid-cols-2 gap-1.5">
      {positionLabels.map(pos => {
        const key = getPayRateKey(pos);
        const existing = rates[key] || rates[pos];
        return (
          <LocationRateRow
            key={pos}
            position={pos}
            existing={existing ? { id: existing.id, rate: existing.hourly_rate } : null}
            onSave={(posLabel, rate, existingId) => saveRate(posLabel, rate, existingId)}
            onClear={clearRate}
          />
        );
      })}
    </div>
  );
}

function LocationRateRow({ position, existing, onSave, onClear }) {
  const [val, setVal] = React.useState(existing?.rate ?? '');
  const [dirty, setDirty] = React.useState(false);

  React.useEffect(() => {
    setVal(existing?.rate ?? '');
    setDirty(false);
  }, [existing]);

  return (
    <div className="flex items-center justify-between p-2 bg-gray-50 rounded border border-gray-100">
      <span className="text-sm text-gray-700 font-medium">{position}</span>
      <div className="flex items-center space-x-1">
        <span className="text-gray-400 text-xs">$</span>
        <input
          type="number" min="0" step="0.5"
          placeholder="base"
          value={val}
          onChange={e => { setVal(e.target.value); setDirty(true); }}
          className="w-16 px-2 py-1 border border-gray-300 rounded text-xs text-right focus:ring-1 focus:ring-red-500"
        />
        <span className="text-gray-400 text-xs">/hr</span>
        {dirty && val && (
          <button onClick={() => { onSave(position, val, existing?.id); setDirty(false); }}
            className="bg-green-600 text-white px-2 py-1 rounded text-xs hover:bg-green-700">
            <Save size={11} />
          </button>
        )}
        {existing?.id && !dirty && (
          <button onClick={() => { onClear(existing.id); setVal(''); }}
            className="text-gray-300 hover:text-red-400 p-1"><XCircle size={13} /></button>
        )}
      </div>
    </div>
  );
}

export default function LocationsTab({ positions, onPayRatesChanged }) {
  const confirm = useConfirm();
  const notify = useToast();
  // --- Locations state ---
  const [locations, setLocations] = useState([]);
  const [loadingLocations, setLoadingLocations] = useState(true);
  const [showAddLocation, setShowAddLocation] = useState(false);
  const [editingLocation, setEditingLocation] = useState(null);
  const [locationForm, setLocationForm] = useState({
    name: '', city: '', state: '', timezone: 'America/Chicago',
    center_zip: '', radius_miles: 30,
    rules: { default_dress_code: '', notes: '' },
    is_active: true
  });
  const [savingLocation, setSavingLocation] = useState(false);
  const [expandedLocationRates, setExpandedLocationRates] = useState(null);
  const loadLocations = async () => {
    setLoadingLocations(true);
    try {
      const { data, error } = await supabase
        .from('locations')
        .select('*')
        .order('name');
      if (error) throw error;
      setLocations(data || []);
    } catch (err) {
      console.error('Error loading locations:', err.message);
    } finally {
      setLoadingLocations(false);
    }
  };

  const resetLocationForm = () => {
    setLocationForm({
      name: '', city: '', state: '', timezone: 'America/Chicago',
      address: '',
      center_zip: '', radius_miles: 30,
      service_radius_miles: 50,
      rules: { default_dress_code: '', notes: '' },
      is_active: true
    });
  };

  const openAddLocation = () => {
    resetLocationForm();
    setEditingLocation(null);
    setShowAddLocation(true);
  };

  const openEditLocation = (loc) => {
    setLocationForm({
      name: loc.name || '',
      city: loc.city || '',
      state: loc.state || '',
      timezone: loc.timezone || 'America/Chicago',
      address: loc.address || '',
      center_zip: loc.center_zip || '',
      radius_miles: loc.radius_miles || 30,
      service_radius_miles: loc.service_radius_miles || 50,
      rules: {
        default_dress_code: loc.rules?.default_dress_code || '',
        notes: loc.rules?.notes || ''
      },
      is_active: loc.is_active !== false
    });
    setEditingLocation(loc);
    setShowAddLocation(true);
  };

  const saveLocation = async () => {
    if (!locationForm.name.trim()) {
      notify('Location name is required.');
      return;
    }
    setSavingLocation(true);
    try {
      const payload = {
        name: locationForm.name.trim(),
        city: locationForm.city.trim() || null,
        state: locationForm.state.trim() || null,
        timezone: locationForm.timezone,
        address: locationForm.address.trim() || null,
        center_zip: locationForm.center_zip.trim() || null,
        radius_miles: Number(locationForm.radius_miles) || 30,
        service_radius_miles: Number(locationForm.service_radius_miles) || 50,
        rules: locationForm.rules,
        is_active: locationForm.is_active
      };

      if (editingLocation) {
        const { error } = await supabase.from('locations').update(payload).eq('id', editingLocation.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('locations').insert([payload]);
        if (error) throw error;
      }

      await loadLocations();
      setShowAddLocation(false);
      setEditingLocation(null);
      resetLocationForm();
      if (onPayRatesChanged) onPayRatesChanged();
    } catch (err) {
      notify('Error saving location: ' + err.message);
    } finally {
      setSavingLocation(false);
    }
  };

  const toggleLocationActive = async (loc) => {
    try {
      const { error } = await supabase
        .from('locations')
        .update({ is_active: !loc.is_active })
        .eq('id', loc.id);
      if (error) throw error;
      await loadLocations();
    } catch (err) {
      notify('Error updating location: ' + err.message);
    }
  };

  const deleteLocation = async (loc) => {
    if (loc.name === 'Main') {
      notify('The default "Main" location cannot be deleted.');
      return;
    }
    if (!(await confirm(`Delete "${loc.name}"? This cannot be undone. Events linked to this location will lose their location.`))) return;
    try {
      const { error } = await supabase
        .from('locations')
        .delete()
        .eq('id', loc.id);
      if (error) throw error;
      await loadLocations();
    } catch (err) {
      notify('Error deleting location: ' + err.message);
    }
  };

  useEffect(() => {
    loadLocations();
  }, []);

  return (
    <div className="space-y-4">

      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-xl font-bold text-gray-900">Locations</h3>
          <p className="text-sm text-gray-500 mt-0.5">Manage the markets your business operates in</p>
        </div>
        <button
          onClick={openAddLocation}
          className="bg-red-900 text-white px-4 py-2 rounded-lg hover:bg-red-800 flex items-center space-x-2 text-sm"
        >
          <Plus size={16} />
          <span>Add Location</span>
        </button>
      </div>

      {/* Add / Edit Form */}
      {showAddLocation && (
        <div className="bg-white rounded-lg shadow p-6 border-l-4 border-red-900">
          <h4 className="text-lg font-bold text-gray-900 mb-4">
            {editingLocation ? `Edit: ${editingLocation.name}` : 'New Location'}
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Location Name *</label>
              <input
                type="text"
                value={locationForm.name}
                onChange={e => setLocationForm({ ...locationForm, name: e.target.value })}
                placeholder="e.g. Milwaukee, Chicago North"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Timezone</label>
              <select
                value={locationForm.timezone}
                onChange={e => setLocationForm({ ...locationForm, timezone: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
              >
                <option value="America/New_York">Eastern (ET)</option>
                <option value="America/Chicago">Central (CT)</option>
                <option value="America/Denver">Mountain (MT)</option>
                <option value="America/Phoenix">Arizona (MST)</option>
                <option value="America/Los_Angeles">Pacific (PT)</option>
                <option value="America/Anchorage">Alaska (AKT)</option>
                <option value="Pacific/Honolulu">Hawaii (HST)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">City</label>
              <input
                type="text"
                value={locationForm.city}
                onChange={e => setLocationForm({ ...locationForm, city: e.target.value })}
                placeholder="e.g. Milwaukee"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">State</label>
              <input
                type="text"
                value={locationForm.state}
                onChange={e => setLocationForm({ ...locationForm, state: e.target.value })}
                placeholder="e.g. WI"
                maxLength={2}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-gray-700 mb-1">Warehouse / Hub Address</label>
              <input
                type="text"
                value={locationForm.address}
                onChange={e => setLocationForm({ ...locationForm, address: e.target.value })}
                placeholder="e.g. 535 S 93rd St, Milwaukee, WI 53214"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
              />
              <p className="text-xs text-gray-400 mt-1">Used as the travel origin when calculating worker travel pay for events in this location.</p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Center Zip Code</label>
              <input
                type="text"
                value={locationForm.center_zip}
                onChange={e => setLocationForm({ ...locationForm, center_zip: e.target.value })}
                placeholder="e.g. 53214"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
              />
              <p className="text-xs text-gray-400 mt-1">Geographic center of this location's service area</p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Service Radius (miles)</label>
              <input
                type="number"
                value={locationForm.service_radius_miles}
                onChange={e => setLocationForm({ ...locationForm, service_radius_miles: e.target.value })}
                placeholder="50"
                min="1"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
              />
              <p className="text-xs text-gray-400 mt-1">Events within this radius are considered part of this location</p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Default Dress Code</label>
              <input
                type="text"
                value={locationForm.rules.default_dress_code}
                onChange={e => setLocationForm({ ...locationForm, rules: { ...locationForm.rules, default_dress_code: e.target.value } })}
                placeholder="e.g. Vegas on Wheels attire"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Active</label>
              <div className="flex items-center space-x-3 mt-2">
                <button
                  onClick={() => setLocationForm({ ...locationForm, is_active: !locationForm.is_active })}
                  className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors ${locationForm.is_active ? 'bg-green-500' : 'bg-gray-300'}`}
                >
                  <span className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${locationForm.is_active ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
                <span className="text-sm text-gray-600">{locationForm.is_active ? 'Active' : 'Inactive'}</span>
              </div>
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-gray-700 mb-1">Notes</label>
              <textarea
                value={locationForm.rules.notes}
                onChange={e => setLocationForm({ ...locationForm, rules: { ...locationForm.rules, notes: e.target.value } })}
                placeholder="Any location-specific notes for admin reference..."
                rows={2}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
              />
            </div>
          </div>
          <div className="flex space-x-3">
            <button
              onClick={saveLocation}
              disabled={savingLocation}
              className="bg-red-900 text-white px-5 py-2 rounded-lg hover:bg-red-800 disabled:bg-gray-400 flex items-center space-x-2 text-sm"
            >
              <Save size={15} />
              <span>{savingLocation ? 'Saving...' : editingLocation ? 'Save Changes' : 'Create Location'}</span>
            </button>
            <button
              onClick={() => { setShowAddLocation(false); setEditingLocation(null); resetLocationForm(); }}
              className="px-5 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 text-sm"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Location Cards */}
      {loadingLocations ? (
        <div className="flex items-center justify-center py-12">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-red-900"></div>
        </div>
      ) : locations.length === 0 ? (
        <div className="bg-white rounded-lg shadow p-12 text-center">
          <MapPin size={48} className="mx-auto text-gray-300 mb-4" />
          <p className="text-gray-500">No locations yet. Add your first location above.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {locations.map(loc => (
            <div
              key={loc.id}
              className={`bg-white rounded-lg shadow p-5 border-l-4 ${loc.is_active ? 'border-green-500' : 'border-gray-300'}`}
            >
              <div className="flex items-start justify-between mb-2">
                <div>
                  <div className="flex items-center space-x-2">
                    <MapPin size={16} className={loc.is_active ? 'text-green-600' : 'text-gray-400'} />
                    <h4 className="font-bold text-gray-900 text-lg">{loc.name}</h4>
                    {!loc.is_active && (
                      <span className="text-xs bg-gray-100 text-gray-500 px-2 py-0.5 rounded-full">Inactive</span>
                    )}
                  </div>
                  {(loc.city || loc.state) && (
                    <p className="text-sm text-gray-500 mt-0.5 ml-6">
                      {[loc.city, loc.state].filter(Boolean).join(', ')}
                    </p>
                  )}
                </div>
                <div className="flex items-center space-x-1">
                  <button
                    onClick={() => openEditLocation(loc)}
                    className="p-2 text-blue-600 hover:bg-blue-50 rounded transition-colors"
                    title="Edit"
                  >
                    <Edit size={15} />
                  </button>
                  <button
                    onClick={() => toggleLocationActive(loc)}
                    className={`p-2 rounded transition-colors ${loc.is_active ? 'text-yellow-600 hover:bg-yellow-50' : 'text-green-600 hover:bg-green-50'}`}
                    title={loc.is_active ? 'Deactivate' : 'Activate'}
                  >
                    {loc.is_active ? <ToggleRight size={15} /> : <ToggleLeft size={15} />}
                  </button>
                  {loc.name !== 'Main' && (
                    <button
                      onClick={() => deleteLocation(loc)}
                      className="p-2 text-red-600 hover:bg-red-50 rounded transition-colors"
                      title="Delete"
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
              </div>
              <div className="ml-6 space-y-1 text-xs text-gray-500">
                <p>🕐 {loc.timezone}</p>
                {loc.address && (
                  <p>🏭 {loc.address}</p>
                )}
                {loc.center_zip && (
                  <p>📍 Zip {loc.center_zip} · {loc.service_radius_miles || 50} mi service radius</p>
                )}
                {loc.rules?.default_dress_code && (
                  <p>👔 {loc.rules.default_dress_code}</p>
                )}
                {loc.rules?.notes && (
                  <p className="text-gray-400 italic">"{loc.rules.notes}"</p>
                )}
              </div>

              {/* Pay Rate Overrides expansion */}
              <div className="mt-3 ml-6">
                <button
                  onClick={() => setExpandedLocationRates(expandedLocationRates === loc.id ? null : loc.id)}
                  className="flex items-center space-x-1 text-xs text-blue-600 hover:text-blue-800 font-medium"
                >
                  <DollarSign size={12} />
                  <span>Pay Rate Overrides</span>
                  {expandedLocationRates === loc.id ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                </button>
                {expandedLocationRates === loc.id && (
                  <LocationPayRates
                    location={loc}
                    positions={positions}
                    onPayRatesChanged={onPayRatesChanged}
                  />
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
