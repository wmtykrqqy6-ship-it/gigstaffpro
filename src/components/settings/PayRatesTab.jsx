import React, { useState, useEffect } from 'react';
import { Plus, Trash2, XCircle, MapPin, Save, DollarSign } from 'lucide-react';
import { supabase } from '../../supabaseClient';
import { getPayRateKey } from '../../utils/positionHelpers';
import { useConfirm } from '../ui/ConfirmDialog';
import { useToast } from '../ui/Toast';
import MinimumHoursCard from './MinimumHoursCard';

// Settings > Pay > Pay rates: base hourly rates, travel tiers and location bonuses.

// --- Position rate row (uses position label, saves by key) ---
function PositionRateRow({ label, currentRate, onSave }) {
  const [val, setVal] = React.useState(currentRate);
  const [dirty, setDirty] = React.useState(false);

  React.useEffect(() => {
    setVal(currentRate);
    setDirty(false);
  }, [currentRate]);

  return (
    <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg border border-gray-200">
      <span className="font-medium text-gray-900">{label}</span>
      <div className="flex items-center space-x-2">
        <span className="text-gray-500 text-sm">$</span>
        <input
          type="number" min="0" step="0.5"
          value={val}
          placeholder="—"
          onChange={e => { setVal(e.target.value); setDirty(true); }}
          className="w-20 px-2 py-1 border border-gray-300 rounded text-sm text-right focus:ring-2 focus:ring-red-500"
        />
        <span className="text-gray-500 text-sm">/hr</span>
        {dirty && (
          <button onClick={() => { onSave(val); setDirty(false); }}
            className="bg-green-600 text-white px-3 py-1 rounded text-sm hover:bg-green-700 flex items-center space-x-1">
            <Save size={13} /><span>Save</span>
          </button>
        )}
      </div>
    </div>
  );
}

// --- Travel Tier inline-edit row ---
function TravelTierRow({ tier, onSave }) {
  const [min, setMin] = React.useState(tier.min_miles);
  const [max, setMax] = React.useState(tier.max_miles);
  const [pay, setPay] = React.useState(tier.pay_amount);
  const [dirty, setDirty] = React.useState(false);

  const handleSave = () => {
    onSave(tier.id, 'min_miles', min);
    onSave(tier.id, 'max_miles', max);
    onSave(tier.id, 'pay_amount', pay);
    setDirty(false);
  };

  return (
    <div className="grid grid-cols-3 gap-3 items-center p-3 bg-gray-50 rounded-lg border border-gray-200">
      <input type="number" value={min} min="0"
        onChange={e => { setMin(e.target.value); setDirty(true); }}
        className="px-2 py-1 border border-gray-300 rounded text-sm text-right focus:ring-2 focus:ring-red-500" />
      <input type="number" value={max} min="0"
        onChange={e => { setMax(e.target.value); setDirty(true); }}
        className="px-2 py-1 border border-gray-300 rounded text-sm text-right focus:ring-2 focus:ring-red-500" />
      <div className="flex items-center space-x-2">
        <span className="text-gray-500 text-sm">$</span>
        <input type="number" value={pay} min="0"
          onChange={e => { setPay(e.target.value); setDirty(true); }}
          className="flex-1 px-2 py-1 border border-gray-300 rounded text-sm text-right focus:ring-2 focus:ring-red-500" />
        {dirty && (
          <button onClick={handleSave}
            className="bg-green-600 text-white px-2 py-1 rounded text-sm hover:bg-green-700">
            <Save size={13} />
          </button>
        )}
      </div>
    </div>
  );
}

export default function PayRatesTab({ positions, onPayRatesChanged }) {
  const confirm = useConfirm();
  const notify = useToast();
  // --- Pay Rates state ---
  const [payRatesList, setPayRatesList] = useState([]);
  const [travelTiersList, setTravelTiersList] = useState([]);
  const [locationBonuses, setLocationBonuses] = useState([]);
  const [loadingPayRates, setLoadingPayRates] = useState(false);
  const [newLocationBonus, setNewLocationBonus] = useState({ name: '', zip: '', bonus_amount: '' });
  const [addingLocationBonus, setAddingLocationBonus] = useState(false);

  const loadPayRatesData = async () => {
    setLoadingPayRates(true);
    try {
      const [{ data: rates }, { data: tiers }, { data: bonusData }] = await Promise.all([
        supabase.from('pay_rates').select('*').order('position'),
        supabase.from('travel_tiers').select('*').order('min_miles'),
        supabase.from('bonuses').select('*'),
      ]);
      setPayRatesList(rates || []);
      setTravelTiersList(tiers || []);
      setLocationBonuses((bonusData || []).filter(b => b.zip_code));
    } catch (err) { console.error('loadPayRatesData:', err); }
    finally { setLoadingPayRates(false); }
  };

  // Build a map: normalizedKey → pay_rates row, for quick lookup
  const payRatesMap = {};
  payRatesList.forEach(r => {
    payRatesMap[getPayRateKey(r.position)] = r;
    payRatesMap[r.position] = r; // also allow direct match
  });

  // Save by position label — upsert if no matching row exists yet
  const savePayRateByPosition = async (positionLabel, newRate) => {
    const rate = parseFloat(newRate);
    if (isNaN(rate) || rate < 0) { notify('Enter a valid rate'); return; }
    const key = getPayRateKey(positionLabel);
    const existing = payRatesMap[key] || payRatesMap[positionLabel];
    try {
      if (existing) {
        const { error } = await supabase.from('pay_rates').update({ hourly_rate: rate }).eq('id', existing.id);
        if (error) throw error;
      } else {
        // Create new row using the normalized key as position name
        const { error } = await supabase.from('pay_rates').insert({ position: key, hourly_rate: rate });
        if (error) throw error;
      }
      loadPayRatesData();
      if (onPayRatesChanged) onPayRatesChanged();
    } catch (err) {
      notify('Error saving pay rate: ' + err.message);
    }
  };

  useEffect(() => {
    loadPayRatesData();
  }, []);

  const saveTravelTier = async (id, field, value) => {
    const num = parseFloat(value);
    if (isNaN(num)) return;
    try {
      const { error } = await supabase.from('travel_tiers').update({ [field]: num }).eq('id', id);
      if (error) throw error;
      loadPayRatesData();
      if (onPayRatesChanged) onPayRatesChanged();
    } catch (err) {
      notify('Error saving travel tier: ' + err.message);
    }
  };

  const saveLocationBonus = async () => {
    const { name, zip, bonus_amount } = newLocationBonus;
    if (!name || !zip || !bonus_amount) { notify('Fill in all fields'); return; }
    try {
      const { error } = await supabase.from('bonuses').insert({ bonus_name: name, bonus_amount: parseFloat(bonus_amount), zip_code: zip });
      if (error) throw error;
      setNewLocationBonus({ name: '', zip: '', bonus_amount: '' });
      setAddingLocationBonus(false);
      loadPayRatesData();
      if (onPayRatesChanged) onPayRatesChanged();
    } catch (err) {
      notify('Error saving location bonus: ' + err.message);
    }
  };

  const deleteLocationBonus = async (id) => {
    if (!(await confirm('Delete this location bonus?'))) return;
    try {
      const { error } = await supabase.from('bonuses').delete().eq('id', id);
      if (error) throw error;
      loadPayRatesData();
      if (onPayRatesChanged) onPayRatesChanged();
    } catch (err) {
      notify('Error deleting location bonus: ' + err.message);
    }
  };

  return (
    <div className="space-y-6">

      {/* Info banner */}
      <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 flex items-start space-x-2">
        <span className="text-blue-500 mt-0.5">💡</span>
        <p className="text-sm text-blue-800">These are your <strong>base rates</strong> — used when no location-specific override applies. To set per-location rates, go to the <strong>Locations tab</strong> and expand any location's Pay Rate Overrides.</p>
      </div>
      <div className="bg-white rounded-lg shadow p-6">
        <div className="flex items-center space-x-2 mb-1">
          <DollarSign size={20} className="text-red-900" />
          <h3 className="text-xl font-bold text-gray-900">Position Hourly Rates</h3>
        </div>
        <p className="text-sm text-gray-500 mb-4">Base pay per hour for each dealer/staff position.</p>
        {loadingPayRates ? (
          <p className="text-sm text-gray-400">Loading...</p>
        ) : (
          <div className="space-y-2">
            {positions.map(pos => {
              const label = pos.label || pos;
              const key = getPayRateKey(label);
              const existing = payRatesMap[key] || payRatesMap[label];
              return (
                <PositionRateRow
                  key={label}
                  label={label}
                  currentRate={existing?.hourly_rate ?? ''}
                  onSave={(rate) => savePayRateByPosition(label, rate)}
                />
              );
            })}
            {positions.length === 0 && <p className="text-sm text-gray-400">No positions configured. Add positions in the Positions tab first.</p>}
          </div>
        )}
      </div>

      {/* Minimum paid hours per shift (payHelpers.js) */}
      <MinimumHoursCard positions={positions} onSaved={onPayRatesChanged} />

      {/* Travel Pay Tiers */}
      <div className="bg-white rounded-lg shadow p-6">
        <div className="flex items-center space-x-2 mb-1">
          <span className="text-xl">🚗</span>
          <h3 className="text-xl font-bold text-gray-900">Travel Pay Tiers</h3>
        </div>
        <p className="text-sm text-gray-500 mb-4">Flat travel bonus based on one-way miles from warehouse to event.</p>
        {loadingPayRates ? (
          <p className="text-sm text-gray-400">Loading...</p>
        ) : (
          <div className="space-y-2">
            <div className="grid grid-cols-3 gap-3 text-xs font-semibold text-gray-500 uppercase px-3 mb-1">
              <span>Min Miles</span><span>Max Miles</span><span>Flat Pay ($)</span>
            </div>
            {travelTiersList.map(tier => (
              <TravelTierRow key={tier.id} tier={tier} onSave={saveTravelTier} />
            ))}
            {travelTiersList.length === 0 && <p className="text-sm text-gray-400">No travel tiers configured.</p>}
          </div>
        )}
      </div>

      {/* Location Bonuses */}
      <div className="bg-white rounded-lg shadow p-6">
        <div className="flex items-center justify-between mb-1">
          <div className="flex items-center space-x-2">
            <MapPin size={20} className="text-red-900" />
            <h3 className="text-xl font-bold text-gray-900">Location Bonuses</h3>
          </div>
          <button
            onClick={() => setAddingLocationBonus(true)}
            className="flex items-center space-x-1 bg-red-900 text-white px-3 py-1.5 rounded-lg text-sm hover:bg-red-800"
          >
            <Plus size={15} /><span>Add</span>
          </button>
        </div>
        <p className="text-sm text-gray-500 mb-4">Extra flat bonus for events at specific zip codes (e.g. Lake Geneva 53147 = +$15).</p>
        {addingLocationBonus && (
          <div className="grid grid-cols-3 gap-2 mb-3 p-3 bg-gray-50 rounded-lg border border-gray-200">
            <input type="text" placeholder="Name (e.g. Lake Geneva)" value={newLocationBonus.name}
              onChange={e => setNewLocationBonus(p => ({...p, name: e.target.value}))}
              className="px-3 py-2 border border-gray-300 rounded text-sm" />
            <input type="text" placeholder="Zip code (e.g. 53147)" value={newLocationBonus.zip}
              onChange={e => setNewLocationBonus(p => ({...p, zip: e.target.value}))}
              className="px-3 py-2 border border-gray-300 rounded text-sm" />
            <div className="flex space-x-2">
              <input type="number" placeholder="Bonus $" value={newLocationBonus.bonus_amount}
                onChange={e => setNewLocationBonus(p => ({...p, bonus_amount: e.target.value}))}
                className="flex-1 px-3 py-2 border border-gray-300 rounded text-sm" />
              <button onClick={saveLocationBonus} className="bg-green-600 text-white px-3 py-2 rounded text-sm hover:bg-green-700"><Save size={15} /></button>
              <button onClick={() => setAddingLocationBonus(false)} className="text-gray-500 px-2 hover:text-gray-700"><XCircle size={18} /></button>
            </div>
          </div>
        )}
        <div className="space-y-2">
          {locationBonuses.map(bonus => (
            <div key={bonus.id} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg border border-gray-200">
              <div>
                <span className="font-medium text-gray-900">{bonus.bonus_name}</span>
                <span className="ml-2 text-xs text-gray-500 bg-gray-200 px-2 py-0.5 rounded-full">zip {bonus.zip_code}</span>
              </div>
              <div className="flex items-center space-x-3">
                <span className="font-bold text-green-700">+${bonus.bonus_amount}</span>
                <button onClick={() => deleteLocationBonus(bonus.id)} className="text-red-500 hover:text-red-700 p-1"><Trash2 size={16} /></button>
              </div>
            </div>
          ))}
          {locationBonuses.length === 0 && !addingLocationBonus && (
            <p className="text-sm text-gray-400">No location bonuses configured. The Lake Geneva bonus is handled separately in the bonuses table.</p>
          )}
        </div>
      </div>
    </div>
  );
}
