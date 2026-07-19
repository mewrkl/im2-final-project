# 0024: Maintenance runs a six-stage pipeline with a cancel path

- Status: Accepted
- Date: 2026-07-19
- Related: ADR-0004 (shared enums), ADR-0025 (stage history), ADR-0026 (cost)

## Context

`Maintenance_Logs.status` carried three values — Scheduled, In Progress,
Completed — and the UI offered two buttons, Start and Complete. That is
enough to say whether a job is open, and nothing else. A unit sitting in the
workshop for a week reads identically on day one and day six, so the two
questions staff actually ask ("what is happening to it?" and "how close is it
to coming back?") had no answer anywhere in the system.

There was also no way to abort. A log opened by mistake could only be driven
to Completed, which recorded a repair that never happened and a cost that was
never spent — and the maintenance-cost report counted it.

## Options considered

- **Expand the status enum into a pipeline (chosen):** the stages become the
  answer to "where is it", and a tracker can render them. Costs a schema
  change and a state machine.
- **Keep three statuses, add a progress bar over them:** no schema change,
  but three dots is a progress bar wearing a costume — it cannot distinguish
  "diagnosing" from "waiting on a supplier", which is the distinction that
  makes a week-long job legible.
- **Add a free-text "current activity" note:** maximally flexible, zero
  structure — unreportable, unfilterable, and it would drift into prose.

## Decision

`status` becomes
`('Scheduled','Diagnosing','Awaiting Parts','In Progress','Testing','Completed','Cancelled')`.

Transition rules live in `server/src/shared/maintenanceStages.js`, which reads
the stage list rather than restating it:

- **Forward only, and skipping is legal.** A Cleaning job has no diagnose or
  parts phase, and `Scheduled -> Completed` in one move was already allowed.
- **Backwards is never legal**, nor is any move out of a terminal stage.
- **`Cancelled` sits off the pipeline**: reachable from any open stage,
  terminal once reached, and it requires a reason note.
- **Both terminal stages release the unit.** The availability revert is
  refcounted against every open log, so a unit with a second open job stays
  held.

The three original values keep their exact spelling, so the enum change is
purely additive and no data migration exists. `In Progress` narrowed in
meaning — from "any active work" to "the repair itself, after diagnosis and
any wait for parts" — and was deliberately **not** renamed: the rename would
have cost the additive property and ~8 assertions to buy a better word.

**Declaration order is load-bearing.** Terminals are declared last, so
`ORDER BY m.status` floats open work above finished work with no enum literal
in the query, and open rows sub-sort by how far along they are.

Every transition now runs through one path, `advanceStage()`: a single
transaction that locks the log with `SELECT ... FOR UPDATE`, judges the move
against the locked row, updates, and reverts availability on a terminal
stage. This replaced a three-branch shape in which `-> In Progress` ran on
the pool with no transaction and inferred 404-vs-409 by re-reading after a
guarded UPDATE reported zero rows — two non-atomic statements a concurrent
request could interleave.

## Consequences

The queue is scannable ("Awaiting Parts · 3 of 6"), a stuck job is visibly
stuck, and a mistaken log can be closed honestly instead of being faked
complete. The 404/409 race is gone, and the lock order is unchanged —
`Maintenance_Logs` then `Inventory`, exactly as the old Completed path
already did; the explicit `FOR UPDATE` only lengthens a window in which that
row was already exclusively locked.

**Given up:** seven stages is more vocabulary than three, and most jobs will
still go Scheduled → In Progress → Completed, so four of the stages earn
their keep only on the jobs that need them. Staff can now record a stage
without doing the work it names, which three statuses made harder to get
wrong. `-> In Progress` gained a transaction it did not previously need. And
the enum is declared in three places (schema, shared enums, the events
table's two columns) that must stay byte-identical, because MySQL has no
`CREATE DOMAIN`.

## Generalizes to

**A status column answers "is this open"; it does not answer "where is
this".** When users are asking about progress through work that takes real
time, the states have to name the work's phases, not its open/closed bit —
and the moment they do, the legality of a move becomes a question about the
CURRENT state, so a fixed whitelist of valid targets stops being expressible
and belongs in a transition function instead. Does NOT hold where the work is
instantaneous or where the phases are genuinely per-job and unpredictable —
there a free-text note or a checklist beats an enum nobody can enumerate.

Sorting may exploit an enum's declaration order; **predicates may not.** A
sort that silently depends on declaration order merely looks wrong when
someone reorders the values, whereas a predicate that does can strand records
in a state with no exit. `revertFromMaintenance` therefore names
`('Completed','Cancelled')` explicitly even though `listLogs` does not.
