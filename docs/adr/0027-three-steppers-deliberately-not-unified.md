# 0027: Three steppers, deliberately not unified

- Status: Accepted
- Date: 2026-07-19
- Related: ADR-0024 (the pipeline the third one renders)

## Context

`RentalSettle.jsx` and `NewRental.jsx` each carry an inline `Stepper`
component. They are near-identical in markup — same `h-7 w-7 rounded-full`
chips, same `bg-accent-600 text-white` for the current step, same
`bg-accent-100 text-accent-700` for a finished one, same connector. Adding the
maintenance stage tracker made a third.

Three copies of the same classes is the textbook trigger for extraction, and
it was raised explicitly during planning. It is recorded here because the
answer was no, and an undocumented "no" gets re-litigated in review.

## Options considered

- **Keep them separate (chosen):** three small components, each shaped by what
  it renders.
- **Extract one shared `Stepper`:** removes the duplicated classes — at the
  cost of a props union wide enough to serve all three (see below).
- **Extract only the chip:** the genuinely shared part is ~6 Tailwind classes
  on a `<span>`; a component wrapping that is indirection, not abstraction.

## Decision

Build `StageTracker.jsx` fresh and leave the two wizard steppers alone.

The three differ in what they *are*, not just how they look:

- `NewRental`'s takes a scalar step index over a fixed module constant.
- `RentalSettle`'s takes a step list and derives its blocks from a *type*
  sequence, collapsing contiguous runs.
- `StageTracker` is a **vertical timeline** over a server-supplied stage list,
  and every row carries a timestamp, an actor and a note read from an event
  history. It has a fourth visual state neither wizard has — **skipped**, a
  stage the job went past without ever entering — and an entirely off-rail
  rendering for `Cancelled`.

A shared component would need to accept: a scalar index or a list or a status
string; optional per-step metadata; horizontal or vertical; three states or
four. That is a union that serves none of the three well, built on a deadline,
at the cost of regressing two working checkout flows.

The identical Tailwind classes are evidence of a shared **visual idiom**, not
a shared component. `StageTracker` copies the chip classes on purpose.

## Consequences

The two wizards are untouched, so the checkout and settlement flows carry no
regression risk from this work. `StageTracker` is free to be exactly what a
timeline needs without a prop that only one caller passes.

**Given up:** the chip styling now lives in three files, so a change to the
accent treatment means three edits, and nothing mechanically keeps them in
step. If a fourth stepper appears — or if the two wizards ever converge on one
shape — this should be revisited; three near-copies is the ceiling, not a
principle.

## Generalizes to

**Identical markup is not sufficient grounds for extraction; identical
*meaning* is.** Two components that look the same but answer different
questions ("which form step am I on" vs "what happened to this unit and when")
will diverge under the next requirement, and the shared abstraction pays for
that divergence with a widening props union until it serves nobody. Extract
when the callers would want the same change; copy when they would not.

Does NOT hold for genuinely shared primitives (a Button, a Modal) where the
question every caller asks really is the same — nor once the copies outnumber
the differences, at which point the duplication is the larger cost.
