import { describe, expect, it } from 'vitest';
import { allocationRows } from './annual-hours-editor.component';

describe('Annual hours editor', () => {
  it('reserves hours from other years and includes the current allocation in the maximum', () => {
    const [row] = allocationRows([
      { id: 'a', hours_played: 100, annualHours: { 2024: 5, 2025: 20, 2026: 30 } }
    ], 2026);
    expect(row).toMatchObject({ previous: 30, max: 75, total: 100 });
  });

  it('puts unassigned hours first and allows reducing fully allocated games', () => {
    const rows = allocationRows([
      { id: 'a', hours_played: 50, annualHours: { 2026: 50 } },
      { id: 'b', hours_played: 12 },
      { id: 'c', hours_played: 10, annualHours: { 2025: 10 } },
      { id: 'd', hours_played: 0 }
    ], 2026);
    expect(rows.map(row => row.id)).toEqual(['b', 'a']);
  });

  it('does not reject valid decimal hour allocations due to rounding', () => {
    const [row] = allocationRows([{ id: 'a', hours_played: 0.3, annualHours: { 2025: 0.1 } }], 2026);
    expect(row.max).toBe(0.2);
  });
});
