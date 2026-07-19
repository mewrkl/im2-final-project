import { TONES, toneOf } from '../lib/statusTones.js';

// Colored pill for known enum values. The value → tone mapping lives in
// lib/statusTones.js (the ONE status-color source, shared with charts and
// summary-card accents) — this component only renders the chip.

const ROLE_TONE = {
  Administrator: 'accent',
  Staff: 'closed',
};

// Role chips aren't statuses — the accent chip class stays local.
const ACCENT_BADGE = 'bg-accent-50 text-accent-700 ring-1 ring-inset ring-accent-600/20';

export default function StatusBadge({ value, kind }) {
  const tone = kind === 'role' ? ROLE_TONE[value] ?? 'closed' : toneOf(value);
  const toneClass = tone === 'accent' ? ACCENT_BADGE : (TONES[tone] ?? TONES.closed).badge;

  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${toneClass}`}
    >
      {value}
    </span>
  );
}
