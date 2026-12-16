import React, { useState, useEffect } from 'react';
import { supabase } from '../../supabaseClient';
import { getHostLabel, setHostLabel } from '../../utils/hostLabelHelper';
import { getBusinessName, setBusinessName, PRODUCT_NAME } from '../../utils/businessName';
import { useToast } from '../ui/Toast';
import QuickBooksCard from '../settings/QuickBooksCard';
import { settingsTopicsFor, pickSettingsTab, topicForTab } from '../../utils/settingsTabs';
import FeaturesCard from '../settings/FeaturesCard';
import OfficePhoneCard from '../settings/OfficePhoneCard';
import ClientAccessLogCard from '../settings/ClientAccessLogCard';
import EmailSettingsTab from '../settings/EmailSettingsTab';
import PricesSettingsTab from '../settings/PricesSettingsTab';
import VenuesTab from '../settings/VenuesTab';
import LocationsTab from '../settings/LocationsTab';
import PayRatesTab from '../settings/PayRatesTab';
import PositionsTab from '../settings/PositionsTab';

export default function SettingsView({
  positions,
  onUpdatePositions,
  onPayRatesChanged,
  onFeaturesChanged,
  staffRole = 'admin'
}) {
  const notify = useToast();
  // Other screens can open a tab directly (e.g. Leads -> Settings > Email).
  const [activeTab, setActiveTab] = useState(() => {
    const t = sessionStorage.getItem('settingsTab');
    sessionStorage.removeItem('settingsTab');
    return pickSettingsTab(t, staffRole);
  });
  const [hostLabelValue, setHostLabelValue] = useState(getHostLabel());
  const [businessNameValue, setBusinessNameValue] = useState(() => {
    const n = getBusinessName();
    return n === PRODUCT_NAME ? '' : n;
  });
  const [saving, setSaving] = useState(false);
  const [paymentTrackingEnabled, setPaymentTrackingEnabled] = useState(true);
  const [loadingPaymentSetting, setLoadingPaymentSetting] = useState(true);
  const [rankAccessDays, setRankAccessDays] = useState({
    1: 0,   // Rank 1 sees immediately
    2: 7,   // Rank 2 sees 7 days before
    3: 10,  // Rank 3 sees 10 days before
    4: 12,  // Rank 4 sees 12 days before
    5: 14   // Rank 5 sees 14 days before
  });
  const [loadingRankAccess, setLoadingRankAccess] = useState(true);
  const [timezone, setTimezone] = useState('America/Chicago');
  const [timeFormat, setTimeFormat] = useState('12'); // '12' or '24'
  const [loadingTimeSettings, setLoadingTimeSettings] = useState(true);

  useEffect(() => {
    loadPaymentTrackingSetting();
    loadRankAccessSettings();
    loadTimeSettings();
  }, []);

  const loadPaymentTrackingSetting = async () => {
    try {
      const { data, error } = await supabase
        .from('settings')
        .select('*')
        .eq('setting_key', 'payment_tracking_enabled')
        .single();
      
      if (!error && data) {
        setPaymentTrackingEnabled(data.setting_value === 'true' || data.setting_value === true);
      } else {
        // Default to enabled
        setPaymentTrackingEnabled(true);
      }
    } catch (error) {
      setPaymentTrackingEnabled(true);
    } finally {
      setLoadingPaymentSetting(false);
    }
  };

  const loadRankAccessSettings = async () => {
    try {
      const { data, error } = await supabase
        .from('settings')
        .select('*')
        .eq('setting_key', 'rank_access_days')
        .single();
      
      if (!error && data && data.setting_value) {
        setRankAccessDays(JSON.parse(data.setting_value));
      }
    } catch (error) {
    } finally {
      setLoadingRankAccess(false);
    }
  };

  const saveRankAccessSettings = async () => {
    setSaving(true);
    try {
      const { data: existing } = await supabase
        .from('settings')
        .select('*')
        .eq('setting_key', 'rank_access_days')
        .single();

      if (existing) {
        const { error } = await supabase
          .from('settings')
          .update({ 
            setting_value: JSON.stringify(rankAccessDays),
            updated_at: new Date().toISOString()
          })
          .eq('setting_key', 'rank_access_days');
        
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('settings')
          .insert([{
            setting_key: 'rank_access_days',
            setting_value: JSON.stringify(rankAccessDays)
          }]);
        
        if (error) throw error;
      }

    } catch (error) {
      throw error;
    } finally {
      setSaving(false);
    }
  };

  const loadTimeSettings = async () => {
    try {
      // Load timezone
      const { data: tzData } = await supabase
        .from('settings')
        .select('*')
        .eq('setting_key', 'timezone')
        .single();
      
      if (tzData) {
        setTimezone(tzData.setting_value || 'America/Chicago');
      }

      // Load time format
      const { data: formatData } = await supabase
        .from('settings')
        .select('*')
        .eq('setting_key', 'time_format')
        .single();
      
      if (formatData) {
        setTimeFormat(formatData.setting_value || '12');
      }
    } catch (error) {
    } finally {
      setLoadingTimeSettings(false);
    }
  };

  const saveTimeSettings = async () => {
    setSaving(true);
    try {
      // Save timezone
      const { data: existingTz } = await supabase
        .from('settings')
        .select('*')
        .eq('setting_key', 'timezone')
        .single();

      if (existingTz) {
        const { error } = await supabase
          .from('settings')
          .update({
            setting_value: timezone,
            updated_at: new Date().toISOString()
          })
          .eq('setting_key', 'timezone');
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('settings')
          .insert([{
            setting_key: 'timezone',
            setting_value: timezone
          }]);
        if (error) throw error;
      }

      // Save time format
      const { data: existingFormat } = await supabase
        .from('settings')
        .select('*')
        .eq('setting_key', 'time_format')
        .single();

      if (existingFormat) {
        const { error } = await supabase
          .from('settings')
          .update({
            setting_value: timeFormat,
            updated_at: new Date().toISOString()
          })
          .eq('setting_key', 'time_format');
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('settings')
          .insert([{
            setting_key: 'time_format',
            setting_value: timeFormat
          }]);
        if (error) throw error;
      }

    } catch (error) {
      throw error;
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-3xl font-bold text-gray-900">Settings</h2>
        <p className="text-sm text-gray-600 mt-1">Company, pay, places, and sales &amp; billing settings</p>
      </div>

      {/* Tab Bar: topics, then that topic's tabs (src/utils/settingsTabs.js) */}
      {(() => {
        const topics = settingsTopicsFor(staffRole);
        const activeTopic = topicForTab(activeTab, staffRole) || topics[0];
        return (
          <div className="space-y-2">
            {topics.length > 1 && (
              <div className="flex space-x-1 bg-gray-100 p-1 rounded-lg w-full overflow-x-auto">
                {topics.map(topic => (
                  <button
                    key={topic.id}
                    onClick={() => setActiveTab(topic.tabs[0].id)}
                    className={`flex-1 px-4 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                      activeTopic.id === topic.id
                        ? 'bg-white shadow text-gray-900'
                        : 'text-gray-500 hover:text-gray-700'
                    }`}
                  >
                    {topic.label}
                  </button>
                ))}
              </div>
            )}
            <div className="flex space-x-2 overflow-x-auto">
              {activeTopic.tabs.map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3 py-1.5 rounded-full text-sm whitespace-nowrap transition-colors ${
                    activeTab === tab.id
                      ? 'bg-red-900 text-white font-medium'
                      : 'text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        );
      })()}

      {activeTab === 'venues' && <VenuesTab />}

      {activeTab === 'locations' && <LocationsTab positions={positions} onPayRatesChanged={onPayRatesChanged} />}


      {/* ── SYSTEM TAB ── */}
      {activeTab === 'general' && <OfficePhoneCard />}
      {activeTab === 'general' && (
        <div className="space-y-0 bg-white rounded-lg shadow overflow-hidden">

          {/* Header */}
          <div className="px-6 py-5 border-b border-gray-100">
            <h3 className="text-lg font-bold text-gray-900">System Settings</h3>
            <p className="text-sm text-gray-500 mt-0.5">Configure app-wide preferences. Click Save All at the bottom when done.</p>
          </div>

          {/* Business Name -- the installed app's name (SaaS-ready) */}
          <div className="px-6 py-5 border-b border-gray-100">
            <div className="flex items-start justify-between gap-6">
              <div>
                <p className="font-semibold text-gray-900 text-sm">Business Name</p>
                <p className="text-xs text-gray-500 mt-0.5">
                  Your company's name. Workers see it as the app's name: under the home-screen icon and as "from {businessNameValue.trim() || PRODUCT_NAME}" on notifications.
                  Phones that already installed the app keep the old name until it's removed and added again.
                </p>
              </div>
              <input
                type="text"
                value={businessNameValue}
                onChange={(e) => setBusinessNameValue(e.target.value)}
                maxLength={40}
                placeholder={PRODUCT_NAME}
                className="w-56 px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm flex-shrink-0"
              />
            </div>
          </div>

          {/* Team Leader Label */}
          <div className="px-6 py-5 border-b border-gray-100">
            <div className="flex items-start justify-between gap-6">
              <div>
                <p className="font-semibold text-gray-900 text-sm">Team Leader Label</p>
                <p className="text-xs text-gray-500 mt-0.5">What do you call your event hosts / team leaders? Appears on worker badges, filters, and reports.</p>
              </div>
              <input
                type="text"
                value={hostLabelValue}
                onChange={e => setHostLabelValue(e.target.value)}
                placeholder="e.g. Host, Pit Boss"
                className="w-48 flex-shrink-0 px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm"
                maxLength={30}
              />
            </div>
          </div>

          {/* Payment Tracking */}
          <div className="px-6 py-5 border-b border-gray-100">
            <div className="flex items-center justify-between">
              <div>
                <p className="font-semibold text-gray-900 text-sm">Payment Tracking</p>
                <p className="text-xs text-gray-500 mt-0.5">
                  {paymentTrackingEnabled ? 'Workers can see pay info on their assignments.' : 'Payment info is hidden from workers.'}
                </p>
              </div>
              {loadingPaymentSetting ? (
                <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-red-900" />
              ) : (
                <button
                  onClick={() => setPaymentTrackingEnabled(!paymentTrackingEnabled)}
                  className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors flex-shrink-0 ${paymentTrackingEnabled ? 'bg-green-500' : 'bg-gray-300'}`}
                >
                  <span className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${paymentTrackingEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              )}
            </div>
          </div>

          {/* Time & Date */}
          <div className="px-6 py-5 border-b border-gray-100">
            <p className="font-semibold text-gray-900 text-sm mb-3">Time & Date</p>
            {loadingTimeSettings ? (
              <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-red-900" />
            ) : (
              <div className="flex flex-wrap gap-6">
                <div>
                  <label className="block text-xs text-gray-500 mb-1">Timezone</label>
                  <select
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm"
                    disabled={saving}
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
                  <label className="block text-xs text-gray-500 mb-2">Time Format</label>
                  <div className="flex space-x-4">
                    <label className="flex items-center space-x-2 cursor-pointer text-sm">
                      <input type="radio" value="12" checked={timeFormat === '12'} onChange={(e) => setTimeFormat(e.target.value)} disabled={saving} className="w-4 h-4 text-red-900" />
                      <span>12-hour (2:30 PM)</span>
                    </label>
                    <label className="flex items-center space-x-2 cursor-pointer text-sm">
                      <input type="radio" value="24" checked={timeFormat === '24'} onChange={(e) => setTimeFormat(e.target.value)} disabled={saving} className="w-4 h-4 text-red-900" />
                      <span>24-hour (14:30)</span>
                    </label>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Rank-Based Event Access */}
          <div className="px-6 py-5 border-b border-gray-100">
            <p className="font-semibold text-gray-900 text-sm mb-1">Worker Event Access (Rank-Based)</p>
            <p className="text-xs text-gray-500 mb-5">Set how many days before an event each rank can see and sign up. Rank 1 (most experienced) always gets first access. Events booked 14 days or less before the date go to every rank at once.</p>
            {loadingRankAccess ? (
              <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-red-900" />
            ) : (() => {
              const rankColors = ['bg-red-900','bg-red-700','bg-orange-400','bg-yellow-500','bg-gray-400'];
              const rankLabels = ['Rank 1','Rank 2','Rank 3','Rank 4','Rank 5'];
              const maxDays = Math.max(...Object.values(rankAccessDays), 1);

              return (
                <div className="space-y-5">
                  {/* Inputs row */}
                  <div className="grid grid-cols-5 gap-3">
                    {[1,2,3,4,5].map(rank => (
                      <div key={rank} className="text-center">
                        <div className={`${rankColors[rank-1]} rounded-full h-7 w-7 mx-auto flex items-center justify-center text-white text-xs font-bold mb-2`}>{rank}</div>
                        <input
                          type="number"
                          min="0"
                          value={rankAccessDays[rank]}
                          onChange={(e) => setRankAccessDays({ ...rankAccessDays, [rank]: parseInt(e.target.value, 10) || 0 })}
                          className="w-full px-2 py-1.5 border border-gray-200 rounded text-center text-sm bg-white focus:ring-2 focus:ring-red-500"
                          disabled={saving}
                        />
                        <p className="text-xs text-gray-400 mt-1">days before</p>
                      </div>
                    ))}
                  </div>

                  {/* Visual Timeline */}
                  <div className="bg-gray-50 rounded-xl p-4 border border-gray-200">
                    <div className="flex items-center justify-between text-xs text-gray-400 mb-3">
                      <span className="font-medium text-gray-500">← Event posted</span>
                      <span className="font-medium text-gray-500">Event day →</span>
                    </div>
                    {/* Timeline bar */}
                    <div className="relative h-3 bg-gray-200 rounded-full mb-4">
                      {[1,2,3,4,5].map(rank => {
                        const days = rankAccessDays[rank];
                        const pct = days === 0 ? 0 : Math.min((days / maxDays) * 90, 90);
                        const leftPct = 100 - pct;
                        return (
                          <div
                            key={rank}
                            className={`absolute top-1/2 -translate-y-1/2 h-5 w-5 rounded-full border-2 border-white ${rankColors[rank-1]} flex items-center justify-center text-white font-bold shadow`}
                            style={{ left: `${leftPct}%`, transform: 'translate(-50%, -50%)', fontSize: '9px' }}
                            title={`Rank ${rank}: ${days === 0 ? 'immediately' : `${days} days before`}`}
                          >
                            {rank}
                          </div>
                        );
                      })}
                    </div>
                    {/* Legend */}
                    <div className="space-y-1.5">
                      {[1,2,3,4,5].map(rank => {
                        const days = rankAccessDays[rank];
                        return (
                          <div key={rank} className="flex items-center space-x-2 text-xs">
                            <div className={`${rankColors[rank-1]} rounded-full h-4 w-4 flex items-center justify-center text-white font-bold flex-shrink-0`} style={{fontSize:'8px'}}>{rank}</div>
                            <span className="text-gray-700 font-medium">{rankLabels[rank-1]}</span>
                            <span className="text-gray-400">—</span>
                            <span className="text-gray-600">
                              {days === 0
                                ? 'Sees event immediately when posted'
                                : `Unlocks ${days} day${days !== 1 ? 's' : ''} before the event`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Save All Button */}
          <div className="px-6 py-5 bg-gray-50 flex items-center justify-between">
            <p className="text-xs text-gray-400">Changes won't apply until saved.</p>
            <button
              onClick={async () => {
                setSaving(true);
                try {
                  await setHostLabel(hostLabelValue);
                  await setBusinessName(businessNameValue);
                  await saveRankAccessSettings();
                  await saveTimeSettings();
                  const { data: existingPmt } = await supabase.from('settings').select('*').eq('setting_key', 'payment_tracking_enabled').single();
                  if (existingPmt) {
                    const { error } = await supabase.from('settings').update({ setting_value: paymentTrackingEnabled.toString(), updated_at: new Date().toISOString() }).eq('setting_key', 'payment_tracking_enabled');
                    if (error) throw error;
                  } else {
                    const { error } = await supabase.from('settings').insert([{ setting_key: 'payment_tracking_enabled', setting_value: paymentTrackingEnabled.toString() }]);
                    if (error) throw error;
                  }
                  notify('All settings saved!');
                } catch (err) {
                  notify('Error saving: ' + err.message);
                } finally {
                  setSaving(false);
                }
              }}
              disabled={saving}
              className="bg-red-900 text-white px-8 py-2.5 rounded-lg hover:bg-red-800 disabled:bg-gray-400 font-medium text-sm"
            >
              {saving ? 'Saving...' : '💾 Save All Settings'}
            </button>
          </div>

        </div>
      )}


      {activeTab === 'features' && <FeaturesCard onChanged={onFeaturesChanged} />}
      {activeTab === 'prices' && <PricesSettingsTab positions={positions} />}
      {activeTab === 'quickbooks' && <QuickBooksCard />}
      {activeTab === 'email' && <EmailSettingsTab />}
      {activeTab === 'accesslog' && <ClientAccessLogCard />}
      {activeTab === 'payrates' && <PayRatesTab positions={positions} onPayRatesChanged={onPayRatesChanged} />}
      {activeTab === 'positions' && <PositionsTab positions={positions} onUpdatePositions={onUpdatePositions} />}


    </div>
  );
}
