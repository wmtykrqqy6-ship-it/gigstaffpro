import { describe, it, expect, vi } from 'vitest';
import { buildNotifications } from './notifications';

const base = {
  userRole: 'admin', assignments: [], workers: [], events: [], loggedInWorker: null,
  standbyPromotions: [], workerMessages: [], timeFormat: '12',
  navigate: vi.fn(), goWorkerTab: vi.fn(), setSelectedEvent: vi.fn(), setShowAssignModal: vi.fn(), setOpenMessage: vi.fn(),
};

describe('buildNotifications', () => {
  it('tells an admin about a new application', () => {
    const now = new Date().toISOString();
    const list = buildNotifications({
      ...base,
      workers: [{ id: 'w1', name: 'Sam', created_at: '2020-01-01' }],
      events: [{ id: 'e1', name: 'Gala', date: '2099-01-01', positions: [] }],
      assignments: [{ id: 'a1', worker_id: 'w1', event_id: 'e1', status: 'pending', applied_at: now }],
    });
    expect(list.find(n => n.id === 'pending-a1')?.message).toBe('Sam applied for Gala');
  });

  it('tells a worker their application was approved', () => {
    const now = new Date().toISOString();
    const list = buildNotifications({
      ...base,
      userRole: 'worker',
      loggedInWorker: { id: 'w1' },
      events: [{ id: 'e1', name: 'Gala', date: '2099-01-01' }],
      assignments: [{ id: 'a1', worker_id: 'w1', event_id: 'e1', status: 'approved', updated_at: now, created_at: '2020-01-01' }],
    });
    expect(list.some(n => n.id.startsWith('approved-a1-'))).toBe(true);
  });

  it('returns nothing when no one is signed in', () => {
    expect(buildNotifications({ ...base, userRole: null })).toEqual([]);
  });
});
