import { describe, it, expect } from 'vitest';
import { dropZeroRows } from './chartData.js';

describe('dropZeroRows', () => {
  it('drops zero and keeps order — the chart-side half of the cards-keep-zeros rule', () => {
    const rows = [
      { name: 'Scheduled', value: 2 },
      { name: 'Diagnosing', value: 0 },
      { name: 'Completed', value: '3' }, // API counts arrive as strings too
      { name: 'Cancelled', value: '0' },
    ];
    expect(dropZeroRows(rows)).toEqual([
      { name: 'Scheduled', value: 2 },
      { name: 'Completed', value: '3' },
    ]);
  });
});
