import { describe, it, expect, vi, beforeEach } from 'vitest';
import { toLatin1, downloadReportPdf } from './pdf.js';

describe('toLatin1', () => {
  // jsPDF's built-in fonts are Latin-1. A string containing a character
  // outside that range is not substituted with a fallback glyph — the entire
  // text run is dropped from the page. Every one of these assertions is
  // guarding against text that would silently disappear from a finished-
  // looking report.
  it('maps the peso sign, which jsPDF would otherwise drop the whole string for', () => {
    expect(toLatin1('₱1,200.00')).toBe('PHP 1,200.00');
  });

  it('maps the em dash the tables use for empty cells', () => {
    expect(toLatin1('—')).toBe('-');
    expect(toLatin1('Deposits by rental date · Penalties by date assessed')).toContain('·');
  });

  it('maps smart quotes and ellipses', () => {
    expect(toLatin1('“quoted” it’s…')).toBe('"quoted" it\'s...');
  });

  it('degrades an unforeseen character to a visible placeholder, never to nothing', () => {
    // The failure mode being prevented: a character nobody anticipated
    // silently deleting the line it appears in. A '?' is wrong but visible.
    expect(toLatin1('emoji 😀 here')).toBe('emoji ?? here');
    expect(toLatin1('日本語')).toBe('???');
  });

  it('leaves plain Latin-1 text untouched', () => {
    expect(toLatin1('Jose Cruz - Nikon Z6 III (2026-06-01)')).toBe('Jose Cruz - Nikon Z6 III (2026-06-01)');
    expect(toLatin1('café')).toBe('café');
  });

  it('renders null and undefined as empty, not as the strings "null"/"undefined"', () => {
    expect(toLatin1(null)).toBe('');
    expect(toLatin1(undefined)).toBe('');
    expect(toLatin1(0)).toBe('0');
  });
});

// jsPDF is heavy and writes real files; the seam under test is what the
// builder asks jsPDF to draw, so jsPDF and autoTable are mocked and the calls
// are inspected.
const autoTableCalls = [];
const docCalls = { text: [], save: [], opts: [] };

vi.mock('jspdf', () => {
  class FakeDoc {
    constructor(opts) {
      docCalls.opts.push(opts);
      this.internal = {
        pageSize: { getWidth: () => 595, getHeight: () => 842 },
        getNumberOfPages: () => 1,
      };
      this.lastAutoTable = { finalY: 200 };
    }
    setFont() { return this; }
    setFontSize() { return this; }
    setTextColor() { return this; }
    setDrawColor() { return this; }
    setLineWidth() { return this; }
    line() { return this; }
    text(t) { docCalls.text.push(t); return this; }
    splitTextToSize(t) { return [t]; }
    setPage() { return this; }
    addPage() { return this; }
    save(name) { docCalls.save.push(name); }
  }
  return { jsPDF: FakeDoc };
});

vi.mock('jspdf-autotable', () => ({
  default: (doc, options) => autoTableCalls.push(options),
}));

const MASTHEAD = {
  shopName: 'GGF Rentals',
  shopAddress: '123 Rizal St., Manila',
  shopPhone: '0917-000-0000',
  reportLabel: 'Recovery',
  rangeSummary: 'Jun 1, 2026 – Jul 31, 2026',
  scopeSummary: 'Deposits by rental date · Penalties by date assessed',
  generatedOn: 'Jul 20, 2026',
};

describe('downloadReportPdf', () => {
  beforeEach(() => {
    autoTableCalls.length = 0;
    docCalls.text.length = 0;
    docCalls.save.length = 0;
  });

  it('saves under the given filename and draws one table per section', async () => {
    await downloadReportPdf({
      filename: 'recovery-2026-07-20.pdf',
      masthead: MASTHEAD,
      sections: [
        { title: 'Deposits', columns: [{ key: 'status', header: 'Status' }], rows: [{ status: 'Held' }] },
        { title: 'Detail', columns: [{ key: 'id', header: 'Penalty' }], rows: [{ id: 1 }] },
      ],
    });

    expect(docCalls.save).toEqual(['recovery-2026-07-20.pdf']);
    expect(autoTableCalls).toHaveLength(2);
    expect(autoTableCalls[0].head).toEqual([['Status']]);
    expect(autoTableCalls[0].body).toEqual([['Held']]);
  });

  it('runs every cell through the Latin-1 fold, so no money column comes out blank', async () => {
    await downloadReportPdf({
      filename: 'r.pdf',
      masthead: MASTHEAD,
      sections: [
        {
          columns: [{ key: 'amount', header: 'Amount', pdf: () => '₱1,200.00' }],
          rows: [{ amount: '1200.00' }],
        },
      ],
    });

    expect(autoTableCalls[0].body).toEqual([['PHP 1,200.00']]);
  });

  it('uses a column\'s pdf() when present and the raw value otherwise', async () => {
    await downloadReportPdf({
      filename: 'r.pdf',
      masthead: MASTHEAD,
      sections: [
        {
          columns: [
            { key: 'name', header: 'Name' },
            { key: 'when', header: 'When', pdf: (row) => `formatted:${row.when}` },
          ],
          rows: [{ name: 'Jane', when: '2026-06-01' }],
        },
      ],
    });

    expect(autoTableCalls[0].body).toEqual([['Jane', 'formatted:2026-06-01']]);
  });

  it('repeats the header on every page — a continuation page of unlabelled columns is unreadable on paper', async () => {
    await downloadReportPdf({
      filename: 'r.pdf',
      masthead: MASTHEAD,
      sections: [{ columns: [{ key: 'a', header: 'A' }], rows: [{ a: 1 }] }],
    });

    expect(autoTableCalls[0].showHead).toBe('everyPage');
  });

  it('goes landscape only when a report is too wide for portrait', async () => {
    const cols = (n) => Array.from({ length: n }, (_, i) => ({ key: `c${i}`, header: `C${i}` }));

    // Rental history is twelve columns and unreadable squeezed into portrait;
    // revenue is two and would waste half a landscape page.
    await downloadReportPdf({ filename: 'r.pdf', masthead: MASTHEAD, sections: [{ columns: cols(12), rows: [] }] });
    expect(docCalls.opts.at(-1).orientation).toBe('landscape');

    await downloadReportPdf({ filename: 'r.pdf', masthead: MASTHEAD, sections: [{ columns: cols(2), rows: [] }] });
    expect(docCalls.opts.at(-1).orientation).toBe('portrait');
  });

  it('sizes off the WIDEST section, so a narrow first table cannot squash a wide later one', async () => {
    // Recovery opens with a 6-column deposit rollup and ends with a 9-column
    // penalty detail; orienting off the first section alone would clip it.
    await downloadReportPdf({
      filename: 'r.pdf',
      masthead: MASTHEAD,
      sections: [
        { columns: Array.from({ length: 4 }, (_, i) => ({ key: `a${i}`, header: `A${i}` })), rows: [] },
        { columns: Array.from({ length: 9 }, (_, i) => ({ key: `b${i}`, header: `B${i}` })), rows: [] },
      ],
    });
    expect(docCalls.opts.at(-1).orientation).toBe('landscape');
  });

  it('states the currency once in the masthead, since the cells carry no symbol', async () => {
    await downloadReportPdf({
      filename: 'r.pdf',
      masthead: MASTHEAD,
      sections: [{ columns: [{ key: 'a', header: 'A' }], rows: [] }],
    });

    const flat = docCalls.text.flat().join(' ');
    expect(flat).toContain('All amounts in Philippine pesos (PHP)');
    expect(flat).toContain('GGF Rentals');
    // The scope line is what keeps a merged report honest on paper.
    expect(flat).toContain('Deposits by rental date');
  });
});
