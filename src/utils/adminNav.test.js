import { describe, it, expect } from 'vitest';
import { buildAdminNav, groupForView, roleCanSeeView, ADMIN_NAV_GROUPS } from './adminNav';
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

describe('sales managers', () => {
  it('see Sales first, then Events and Settings, nothing else', () => {
    const nav = buildAdminNav({ staffRole: 'sales_manager' });
    expect(ids(nav)).toEqual(['sales', 'events', 'settings']);
  });

  it('see Events and Settings only when the CRM is off', () => {
    const nav = buildAdminNav({ staffRole: 'sales_manager', features: parseEnabledFeatures({ crm: false }) });
    expect(ids(nav)).toEqual(['events', 'settings']);
  });

  it('cannot see pay, staff or the dashboard', () => {
    for (const v of ['dashboard', 'staff', 'payments', 'timeclock', 'logistics', 'applications', 'reports']) {
      expect(roleCanSeeView(v, 'sales_manager')).toBe(false);
      expect(roleCanSeeView(v, 'admin')).toBe(true);
    }
  });
});
