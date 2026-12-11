import { describe, it, expect } from 'vitest';
import { bookingWindow, windowsOverlap, needsFromLines, needsFromEquipment, checkAvailability, clockTime, goodshuffleBookings } from './availability';

const items = [
  { key: 'blackjack', stock_pool: 'blackjack' },
  { key: 'three_card', stock_pool: 'bonus' },
  { key: 'craps_10', stock_pool: 'craps_10' },
  { key: 'dj', stock_pool: null }
];
const pools = [
  { key: 'blackjack', name: 'Blackjack tables', owned: 40, match_names: ['Blackjack Table'] },
  { key: 'bonus', name: 'Bonus game tables', owned: 13, match_names: ['Three Card Poker', 'Let It Ride'] },
  { key: 'craps_10', name: '10 ft craps tables', owned: 10, match_names: ['10ft Craps Table'] }
];

describe('availability', () => {
  it('builds delivery-to-pickup windows', () => {
    const w = bookingWindow({ date: '2026-12-05', start: '19:00', end: '22:00' });
    expect(w.end - w.start).toBe(120 + 180 + 60);
    const late = bookingWindow({ date: '2026-12-05', start: '21:00', end: '01:00', setup: 0, pickup: 0 });
    expect(late.end - late.start).toBe(240);
    expect(bookingWindow({ date: '2026-12-05', start: '19:00' }).end - bookingWindow({ date: '2026-12-05', start: '19:00' }).start).toBe(360);
    expect(bookingWindow({ date: '', start: '19:00' })).toBeNull();
  });

  it('lets an early party and an evening party share tables', () => {
    const lunch = bookingWindow({ date: '2026-12-05', start: '11:00', end: '14:00' }); // 9:00-15:00
    const evening = bookingWindow({ date: '2026-12-05', start: '18:00', end: '21:00' }); // 16:00-22:00
    const afternoon = bookingWindow({ date: '2026-12-05', start: '15:00', end: '18:00' }); // 13:00-19:00
    expect(windowsOverlap(lunch, evening)).toBe(false);
    expect(windowsOverlap(lunch, afternoon)).toBe(true);
  });

  it('counts what lines and pull sheets need', () => {
    const lines = [
      { key: 'blackjack', category: 'table', qty: 3 },
      { key: 'package_75', category: 'package', qty: 1, contents: [{ key: 'blackjack', qty: 5 }, { key: 'bonus', qty: 1 }, { key: 'craps_10', qty: 1 }] },
      { key: 'dj', category: 'addon', qty: 1 },
      { auto: 'delivery', key: 'setup_fee', qty: 1 }
    ];
    expect(Object.fromEntries(needsFromLines(lines, items))).toEqual({ blackjack: 8, bonus: 1, craps_10: 1 });
    const rows = [
      { item_name: 'Blackjack Table', size_class: 'blackjack', quantity: 4 },
      { item_name: 'Let It Ride', size_class: 'poker', quantity: 1 },
      { item_name: '50 Guests Package', size_class: 'package', quantity: 1 },
      { item_name: 'Chip Trays', size_class: 'accessory', quantity: 4 }
    ];
    expect(Object.fromEntries(needsFromEquipment(rows, pools))).toEqual({ blackjack: 4, bonus: 1 });
  });

  it('flags a pool that runs short, counting only overlapping bookings', () => {
    const window = bookingWindow({ date: '2026-12-05', start: '19:00', end: '22:00' });
    const bookings = [
      { label: 'Party A', window: bookingWindow({ date: '2026-12-05', start: '18:00', end: '21:00' }), needs: new Map([['craps_10', 9]]) },
      { label: 'Party B', window: bookingWindow({ date: '2026-12-05', start: '10:00', end: '13:00' }), needs: new Map([['craps_10', 5]]) },
      { label: 'Quote C', pending: true, window, needs: new Map([['blackjack', 10]]) }
    ];
    const res = checkAvailability({ window, needs: new Map([['craps_10', 2], ['blackjack', 3]]), pools, bookings });
    expect(res[0]).toMatchObject({ key: 'craps_10', booked: 9, free: 1, short: true });
    expect(res[1]).toMatchObject({ key: 'blackjack', booked: 0, pending: 10, free: 40, short: false });
  });

  it('reads Goodshuffle clock times', () => {
    expect(clockTime('7:15 PM CST')).toBe('19:15');
    expect(clockTime('12:00 AM')).toBe('00:00');
    expect(clockTime('12:30 PM')).toBe('12:30');
    expect(clockTime('18:05')).toBe('18:05');
    expect(clockTime('')).toBeNull();
    expect(clockTime('13:00 PM')).toBeNull();
  });

  it('turns Goodshuffle-only projects into bookings', () => {
    const projects = [
      { project_id: '1', status: 'Contract Signed', name: 'Smith', event_date: '2026-12-05', start_time: '18:00', end_time: '21:00',
        items: [{ name: 'Blackjack Table', qty: 3 }, { name: '50 Guests Package', qty: 1 }, { name: 'Let It Ride', qty: 1 }] },
      { project_id: '2', status: 'Quote Sent', name: 'Jones', event_date: '2026-12-05', event_time: '7:00 PM CST', items: [{ name: '10ft Craps Table', qty: 2 }] },
      { project_id: '3', status: 'Contract Signed', name: 'No items', event_date: '2026-12-05' },
      { project_id: '4', status: 'Contract Signed', name: 'Has pull sheet', event_date: '2026-12-05', items: [{ name: 'Blackjack Table', qty: 9 }] },
      { project_id: '5', status: 'New Project', name: 'Empty', event_date: '2026-12-05', items: [] }
    ];
    const { bookings, unknown } = goodshuffleBookings(projects, pools, { coveredProjectIds: [4] });
    expect(bookings).toHaveLength(2);
    expect(bookings[0]).toMatchObject({ label: 'Smith (Goodshuffle)', pending: false });
    expect(Object.fromEntries(bookings[0].needs)).toEqual({ blackjack: 3, bonus: 1 });
    expect(bookings[0].window).toEqual(bookingWindow({ date: '2026-12-05', start: '18:00', end: '21:00' }));
    expect(bookings[1]).toMatchObject({ pending: true });
    expect(bookings[1].window).toEqual(bookingWindow({ date: '2026-12-05', start: '19:00' }));
    expect(unknown).toEqual([expect.objectContaining({ project_id: '3', pending: false })]);
    // no start time: holds the whole day
    const late = bookingWindow({ date: '2026-12-05', start: '20:00', end: '23:00' });
    expect(windowsOverlap(unknown[0].window, late)).toBe(true);
    expect(windowsOverlap(unknown[0].window, bookingWindow({ date: '2026-12-06', start: '20:00' }))).toBe(false);
  });
});
