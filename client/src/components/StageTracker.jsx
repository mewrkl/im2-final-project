import { useEnums } from '../context/EnumsContext.jsx';
import { stageCaption } from '../lib/maintenanceStages.js';
import { formatDateTime } from '../lib/format.js';
import { CheckIcon } from './icons.jsx';

const CANCELLED = 'Cancelled';

// Vertical timeline, not the horizontal Stepper the two checkout wizards use.
// Those track a form the user is filling in right now; this tracks work that
// happened over days, so every row carries a timestamp, an actor and a note,
// and it has a fourth state neither wizard needs — a stage the job SKIPPED.
// Deliberately a separate component (ADR-0027): unifying all three would mean
// a props union that serves none of them.

// Marker treatment per state. Accent is spent only on the current stage — a
// selected/active state — and 'done' takes the quiet accent tint; everything
// else is neutral, so the eye lands on where the job actually is.
const MARKER_CLASSES = {
  done: 'bg-accent-100 text-accent-700',
  current: 'bg-accent-600 text-white',
  skipped: 'border border-dashed border-gray-300 bg-white text-gray-400',
  pending: 'bg-gray-100 text-gray-400',
};

const LABEL_CLASSES = {
  done: 'text-gray-900',
  current: 'font-medium text-gray-900',
  skipped: 'text-gray-400',
  pending: 'text-gray-400',
};

/**
 * Which visual state each pipeline stage is in for this log.
 *
 * `visited` comes from the event history rather than from position, which is
 * the whole reason a skipped stage is distinguishable at all: a job that went
 * Scheduled -> Completed is PAST 'Diagnosing' without ever having been in it,
 * and drawing that as done would claim work nobody did.
 */
function stageStates(stages, currentStage, events) {
  const visited = new Set(events.map((event) => event.to_stage));
  const currentIndex = stages.indexOf(currentStage);

  return stages.map((stage, index) => {
    if (index === currentIndex) return 'current';
    if (visited.has(stage)) return 'done';
    // Behind the job's current position but never entered — skipped. When the
    // job was cancelled, currentIndex is -1 (it left the pipeline), so nothing
    // is behind anything and the untouched stages read as pending instead.
    if (currentIndex !== -1 && index < currentIndex) return 'skipped';
    return 'pending';
  });
}

/** The event that moved this log INTO `stage`, or undefined if it never did. */
function entryEvent(events, stage) {
  return [...events].reverse().find((event) => event.to_stage === stage);
}

export default function StageTracker({ status, events = [] }) {
  const enums = useEnums();
  const stages = enums?.maintenanceStage;

  // Enums load once per session and every control in the app disables until
  // they arrive (ADR-0004); rendering nothing beats rendering a wrong-length
  // rail that reflows a moment later.
  if (!stages) return null;

  const states = stageStates(stages, status, events);
  const cancelled = status === CANCELLED;
  const cancelEvent = cancelled ? entryEvent(events, CANCELLED) : undefined;
  const position = stages.indexOf(status) + 1;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold text-gray-900">Progress</h3>
        {!cancelled && position > 0 && (
          <span className="text-xs tabular-nums text-gray-500">
            Step {position} of {stages.length}
          </span>
        )}
      </div>

      <ol className={`flex flex-col ${cancelled ? 'opacity-60' : ''}`}>
        {stages.map((stage, index) => {
          const state = states[index];
          const event = entryEvent(events, stage);
          const isLast = index === stages.length - 1;

          return (
            <li key={stage} className={`relative flex gap-3 ${isLast ? '' : 'pb-4'}`}>
              {/* Rail. left-3.5 centres a 1px line under the 28px marker; it
                  is a centring calculation, not a spacing value. */}
              {!isLast && (
                <span aria-hidden="true" className="absolute left-3.5 top-7 -ml-px h-full w-px bg-gray-200" />
              )}

              <span
                aria-hidden="true"
                className={`relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${MARKER_CLASSES[state]}`}
              >
                {state === 'done' ? <CheckIcon className="h-3.5 w-3.5" /> : state === 'skipped' ? '–' : index + 1}
              </span>

              <div className="min-w-0 flex-1 pt-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className={`text-sm ${LABEL_CLASSES[state]}`}>{stage}</span>
                  {/* The word, not just the dashed ring — a state must never be
                      carried by colour or shape alone. */}
                  {state === 'skipped' && <span className="text-xs text-gray-400">skipped</span>}
                  {event && (
                    <span className="text-xs tabular-nums text-gray-500">{formatDateTime(event.recorded_at)}</span>
                  )}
                  {event?.recorded_by_name && (
                    <span className="text-xs text-gray-500">· {event.recorded_by_name}</span>
                  )}
                </div>

                {state === 'current' && (
                  <p className="mt-0.5 text-xs text-gray-500">{stageCaption(stage)}</p>
                )}
                {event?.note && <p className="mt-1 text-xs text-gray-600">{event.note}</p>}
              </div>
            </li>
          );
        })}
      </ol>

      {cancelled && (
        // Off-pipeline, so it sits below the rail rather than being squeezed
        // into it. Gray, not red: a cancelled job is a terminal state, not a
        // failure, and StatusBadge tones it the same way.
        <div className="rounded-md bg-gray-50 px-3 py-2 ring-1 ring-inset ring-gray-200">
          <p className="text-sm font-medium text-gray-700">Cancelled — the unit was released without repair.</p>
          {cancelEvent?.note && <p className="mt-1 text-xs text-gray-600">{cancelEvent.note}</p>}
          {cancelEvent && (
            <p className="mt-1 text-xs text-gray-500">
              <span className="tabular-nums">{formatDateTime(cancelEvent.recorded_at)}</span>
              {cancelEvent.recorded_by_name ? ` · ${cancelEvent.recorded_by_name}` : ''}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
