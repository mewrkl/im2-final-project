// RFC 4180 CSV encoding. Columns match the shape report tables already use
// ({ key, header, ... }) so a table's own column list can be passed straight
// through — only `key` and `header` are read here, extra fields (render,
// align, nowrap) are ignored.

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
  const lines = rows.map((row) => columns.map((c) => escapeField(row[c.key])).join(','));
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
