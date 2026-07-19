// Chart-layer data hygiene, applied INSIDE the shared chart components so
// every page inherits it: a zero-value category earns a stat card (the
// cards answer "what states exist" — zeros stay there, muted) but never a
// chart mark or legend entry (charts show "what the data looks like" — a
// zero slice, zero-height bar, or zero legend row is noise).
export const dropZeroRows = (rows) => rows.filter((row) => Number(row.value) > 0);
