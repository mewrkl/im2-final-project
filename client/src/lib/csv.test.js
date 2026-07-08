import { describe, it, expect, vi, afterEach } from 'vitest';
import { toCsv, downloadCsv } from './csv.js';

describe('toCsv', () => {
  it('joins header and rows with CRLF', () => {
    const columns = [
      { key: 'a', header: 'A' },
      { key: 'b', header: 'B' },
    ];
    const rows = [{ a: '1', b: '2' }];
    expect(toCsv(columns, rows)).toBe('A,B\r\n1,2');
  });

  it('quotes fields containing a comma, quote, CR, or LF and doubles inner quotes', () => {
    const columns = [{ key: 'x', header: 'X' }];
    const rows = [
      { x: 'has,comma' },
      { x: 'has"quote' },
      { x: 'has\nnewline' },
      { x: 'has\rcarriage' },
    ];
    const lines = toCsv(columns, rows).split('\r\n');
    expect(lines[1]).toBe('"has,comma"');
    expect(lines[2]).toBe('"has""quote"');
    expect(lines[3]).toBe('"has\nnewline"');
    expect(lines[4]).toBe('"has\rcarriage"');
  });

  it('renders null and undefined as an empty field', () => {
    const columns = [
      { key: 'a', header: 'A' },
      { key: 'b', header: 'B' },
    ];
    const rows = [{ a: null, b: undefined }];
    expect(toCsv(columns, rows)).toBe('A,B\r\n,');
  });

  it('keeps DECIMAL strings verbatim, without renumbering', () => {
    const columns = [{ key: 'amount', header: 'Amount' }];
    const rows = [{ amount: '1400.00' }];
    expect(toCsv(columns, rows)).toBe('Amount\r\n1400.00');
  });

  it('produces just the header row when there are no rows', () => {
    const columns = [{ key: 'a', header: 'A' }];
    expect(toCsv(columns, [])).toBe('A');
  });
});

describe('downloadCsv', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates an object URL, clicks a temporary anchor, and revokes the URL', () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:mock-url');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL });

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    downloadCsv('report.csv', 'A,B\r\n1,2');

    expect(createObjectURL).toHaveBeenCalled();
    expect(clickSpy).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
  });
});
