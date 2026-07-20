// RFC 4180 CSV encoding. Columns match the shape report tables already use
// ({ key, header, ... }) so a table's own column list can be passed straight
// through — `header` and the cell value are read here, extra fields (render,
// align, nowrap) are ignored. A column may carry an optional `csv(row)`
// returning the plain value to export (mirroring the PDF spec's `pdf(row)`),
// for a cell whose on-screen `render` derives something the raw `row[key]`
// doesn't hold — e.g. a rental's settlement word vs. its stored status.

function escapeField(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/["\r\n,]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function toCsv(columns, rows) {
  const header = columns.map((c) => escapeField(c.header)).join(',');
  const lines = rows.map((row) =>
    columns.map((c) => escapeField(c.csv ? c.csv(row) : row[c.key])).join(','),
  );
  return [header, ...lines].join('\r\n');
}

export function downloadCsv(filename, text) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
