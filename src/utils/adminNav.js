// The admin menu: 6 groups, each with its own sub-tabs (Dylan, 2026-12-10:
// "group the 13 tabs into about 6"). Page ids are unchanged, so every
// existing link (Dashboard cards, Settings shortcuts, saved currentView)
// still works; only the menu around them changed.
import { isViewEnabled, DEFAULT_FEATURES } from './features';

// Pages a sales manager (admin_users.role = 'sales_manager') sees: Sales,
// Events, and Settings limited to Prices and Email (Dylan, 2026-12-10).
// Full admins see everything.
export const SALES_MANAGER_VIEWS = ['leads', 'clients', 'messages', 'events', 'schedule', 'settings'];

export function roleCanSeeView(view, staffRole) {
  return staffRole !== 'sales_manager' || SALES_MANAGER_VIEWS.includes(view);
}

export const ADMIN_NAV_GROUPS = [
  { id: 'home', label: 'Home', views: [
    { id: 'dashboard', label: 'Dashboard' },
    { id: 'applications', label: 'Applications', badgeKey: 'applications' },
    { id: 'reports', label: 'Post-event reports', badgeKey: 'reports' },
  ] },
  { id: 'events', label: 'Events', views: [
    { id: 'events', label: 'Events' },
    { id: 'schedule', label: 'Schedule' },
  ] },
  { id: 'sales', label: 'Sales', views: [
    { id: 'leads', label: 'Leads' },
    { id: 'clients', label: 'Clients' },
    { id: 'messages', label: 'Messages' },
  ] },
  { id: 'crew', label: 'Crew', views: [
    { id: 'staff', label: 'Staff' },
    { id: 'timeclock', label: 'Time Clock' },
    { id: 'payments', label: 'Payments', needsPaymentTracking: true },
  ] },
  { id: 'logistics', label: 'Logistics', views: [
    { id: 'logistics', label: 'Logistics' },
  ] },
  { id: 'settings', label: 'Settings', views: [
    { id: 'settings', label: 'Settings' },
  ] },
];

// The groups and sub-tabs this admin should see, with badge counts filled in.
// Groups left with no pages (e.g. Sales when the CRM is off) are dropped.
export function buildAdminNav({ features = DEFAULT_FEATURES, paymentTrackingEnabled = true, badges = {}, staffRole = 'admin' } = {}) {
  return ADMIN_NAV_GROUPS
    .map(group => {
      const views = group.views
        .filter(v => isViewEnabled(v.id, features))
        .filter(v => roleCanSeeView(v.id, staffRole))
        .filter(v => !v.needsPaymentTracking || paymentTrackingEnabled)
        .map(v => ({ id: v.id, label: v.label, badge: Number(badges[v.badgeKey]) || 0 }));
      const badge = views.reduce((sum, v) => sum + v.badge, 0);
      return { id: group.id, label: group.label, views, badge };
    })
    .filter(group => group.views.length > 0)
    // Sales managers' day starts in Sales, so it goes first for them.
    .sort((a, b) => staffRole === 'sales_manager' ? (b.id === 'sales') - (a.id === 'sales') : 0);
}

// Which group a page belongs to (null if none is showing it).
export function groupForView(nav, view) {
  return nav.find(group => group.views.some(v => v.id === view)) || null;
}
