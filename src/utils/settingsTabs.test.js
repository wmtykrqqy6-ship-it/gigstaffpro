import { describe, it, expect } from 'vitest';
import { SETTINGS_TOPICS, settingsTopicsFor, pickSettingsTab, topicForTab } from './settingsTabs';

describe('settings topics', () => {
  it('keeps every old tab and adds QuickBooks', () => {
    const ids = SETTINGS_TOPICS.flatMap(t => t.tabs.map(tab => tab.id));
    for (const id of ['venues', 'locations', 'positions', 'payrates', 'general', 'features', 'prices', 'email', 'accesslog', 'quickbooks']) {
      expect(ids).toContain(id);
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('puts QuickBooks under Sales & Billing', () => {
    expect(topicForTab('quickbooks').label).toBe('Sales & Billing');
  });

  it('gives sales managers Prices and Email only', () => {
    const topics = settingsTopicsFor('sales_manager');
    expect(topics.map(t => t.id)).toEqual(['sales']);
    expect(topics[0].tabs.map(t => t.id)).toEqual(['prices', 'email']);
  });

  it('opens the asked tab when allowed, else the first one', () => {
    expect(pickSettingsTab('email', 'admin')).toBe('email');
    expect(pickSettingsTab(null, 'admin')).toBe('general');
    expect(pickSettingsTab('payrates', 'sales_manager')).toBe('prices');
    expect(pickSettingsTab('email', 'sales_manager')).toBe('email');
  });
});
