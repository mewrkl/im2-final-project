import { useEffect, useRef, useState } from 'react';
import Modal from './Modal.jsx';
import Button from './Button.jsx';
import { getSettings } from '../api/settings.js';
import { TERMS_TABS, RentalTerms, PenaltyTerms } from '../content/terms.jsx';

// The daily penalty rate is fetched once per mount of the app (cached in a
// module-level ref-like variable would survive unmounts too, but caching per
// component instance is enough here — the modal is mounted once by Layout
// and once by NewRental, each its own cache) and reused across reopens so
// reopening the modal never refetches.
export default function TermsModal({ open, onClose, initialTab = 'rental' }) {
  const [tab, setTab] = useState(initialTab);
  const [dailyPenaltyRate, setDailyPenaltyRate] = useState(null);
  const fetchedRef = useRef(false);

  // Reset to the caller's requested tab every time the modal opens, even if
  // the last session left it on a different tab.
  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open || fetchedRef.current) return undefined;
    fetchedRef.current = true;
    let cancelled = false;

    getSettings()
      .then((row) => {
        if (cancelled) return;
        const rate = row?.daily_penalty_rate;
        setDailyPenaltyRate(rate === undefined ? null : rate);
      })
      .catch(() => {
        // No error surfaced and no wrong number rendered — the fallback
        // sentence in PenaltyTerms covers this case.
        if (!cancelled) setDailyPenaltyRate(null);
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Terms & conditions"
      size="lg"
      footer={<Button variant="secondary" onClick={onClose}>Close</Button>}
    >
      <div className="flex flex-col gap-4">
        {/* Roving tabindex: only the selected tab is a Tab stop, and Left/Right
            move between them. That is the WAI-ARIA tabs pattern, and it also
            keeps Modal's focus trap honest — the trap counts anything matching
            its FOCUSABLE_SELECTOR, which excludes tabindex="-1", so the
            unselected tab correctly drops out of the Tab cycle. */}
        <div role="tablist" className="flex flex-wrap gap-1 border-b border-gray-200">
          {TERMS_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`terms-tab-${t.id}`}
              aria-controls={`terms-panel-${t.id}`}
              aria-selected={tab === t.id}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => setTab(t.id)}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                event.preventDefault();
                const index = TERMS_TABS.findIndex((candidate) => candidate.id === tab);
                const delta = event.key === 'ArrowRight' ? 1 : -1;
                const next = TERMS_TABS[(index + delta + TERMS_TABS.length) % TERMS_TABS.length];
                setTab(next.id);
                document.getElementById(`terms-tab-${next.id}`)?.focus();
              }}
              className={`rounded-t-md px-3 py-2 text-sm font-medium transition-colors ${
                tab === t.id ? 'border-b-2 border-accent-600 text-accent-700' : 'text-gray-500 hover:text-gray-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div role="tabpanel" id={`terms-panel-${tab}`} aria-labelledby={`terms-tab-${tab}`}>
          {tab === 'rental' ? <RentalTerms /> : <PenaltyTerms dailyPenaltyRate={dailyPenaltyRate} />}
        </div>
      </div>
    </Modal>
  );
}
