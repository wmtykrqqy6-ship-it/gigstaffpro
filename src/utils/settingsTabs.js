// Settings tabs sorted by topic (Dylan, 2026-12-10). Tab ids are the same as
// before, so shortcuts like Leads -> Settings > Email still work.
// salesOk: a sales manager can open it (see roleCanSeeView in adminNav.js).

export const SETTINGS_TOPICS = [
  { id: 'company', label: 'Company', tabs: [
    { id: 'general', label: 'System' },
    { id: 'features', label: 'Features' },
    { id: 'accesslog', label: 'Access log' },
  ] },
  { id: 'pay', label: 'Pay', tabs: [
    { id: 'payrates', label: 'Pay rates' },
    { id: 'positions', label: 'Positions' },
  ] },
  { id: 'places', label: 'Places', tabs: [
    { id: 'venues', label: 'Venues' },
    { id: 'locations', label: 'Locations' },
  ] },
  { id: 'sales', label: 'Sales & Billing', tabs: [
    { id: 'prices', label: 'Prices', salesOk: true },
    { id: 'email', label: 'Email', salesOk: true },
    { id: 'quickbooks', label: 'QuickBooks' },
  ] },
];

export function settingsTopicsFor(staffRole = 'admin') {
  return SETTINGS_TOPICS
    .map(t => ({ ...t, tabs: t.tabs.filter(tab => staffRole !== 'sales_manager' || tab.salesOk) }))
    .filter(t => t.tabs.length > 0);
}

// The tab to open: the one asked for if this person may see it, else the first.
export function pickSettingsTab(wanted, staffRole = 'admin') {
  const tabs = settingsTopicsFor(staffRole).flatMap(t => t.tabs);
  return tabs.find(t => t.id === wanted)?.id || tabs[0].id;
}

export function topicForTab(tabId, staffRole = 'admin') {
  return settingsTopicsFor(staffRole).find(t => t.tabs.some(tab => tab.id === tabId)) || null;
}
