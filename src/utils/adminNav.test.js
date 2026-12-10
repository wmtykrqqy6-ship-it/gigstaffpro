import { describe, it, expect } from 'vitest';
import { buildAdminNav, groupForView, ADMIN_NAV_GROUPS } from './adminNav';
import { parseEnabledFeatures } from './features';

const ids = (nav) => nav.map(g => g.id);

describe('buildAdminNav', () => {
  it('shows 6 groups with everything on', () => {
    expect(ids(buildAdminNav())).toEqual(['home', 'events', 'sales', 'crew', 'logistics', 'settings']);
  });

  it('keeps every one of the old 13 pages somewhere', () => {
    const all = ADMIN_NAV_GROUPS.flatMap(g => g.views.map(v => v.id));
    for (const page of ['dashboard', 'events', 'clients', 'leads', 'messages', 'schedule', 'applications',
      'logistics', 'timeclock', 'staff', 'payments', 'reports', 'settings']) {
      expect(all).toContain(page);
    }
    expect(new Set(all).size).toBe(all.length);
  });

  it('drops Sales when the CRM is off and Logistics when logistics is off', () => {
    const nav = buildAdminNav({ features: parseEnabledFeatures({ crm: false, logistics: false }) });
    expect(ids(nav)).toEqual(['home', 'events', 'crew', 'settings']);
  });

  it('drops Time Clock from Crew when it is off', () => {
    const nav = buildAdminNav({ features: parseEnabledFeatures({ timeclock: false }) });
    expect(groupForView(nav, 'staff').views.map(v => v.id)).toEqual(['staff', 'payments']);
    expect(groupForView(nav, 'timeclock')).toBeNull();
  });

  it('hides Payments when payment tracking is off', () => {
    const nav = buildAdminNav({ paymentTrackingEnabled: false });
    expect(groupForView(nav, 'payments')).toBeNull();
  });

  it('adds up badges on the group', () => {
    const nav = buildAdminNav({ badges: { applications: 2, reports: '3' } });
    const home = groupForView(nav, 'dashboard');
    expect(home.badge).toBe(5);
    expect(home.views.find(v => v.id === 'applications').badge).toBe(2);
  });
});
