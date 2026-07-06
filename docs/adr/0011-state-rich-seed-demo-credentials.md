# ADR-0011: State-rich seed data + documented demo credentials

- **Status:** Accepted
- **Date:** 2026-07-07
- **Related:** PRD §6 ("report queries return sane results against seed
  data"); pre-architecture review blindspots #6, #7

## Context

The five reports and the entire demo look broken against empty or flat seed
data, and the grader judges what they can run. The seed is therefore a graded
deliverable in its own right, not test fixture afterthought.

## Decision

`db/seed.sql` is idempotent (child-first deletes, AUTO_INCREMENT resets) and
**covers every reachable lifecycle state**:

- Inventory: all four availability states (Available, Rented Out,
  Under Maintenance, Retired).
- Rentals: active on-time; overdue while-out — seeded directly in the
  `Overdue` state (the state ADR-0009's flip produces) so the standalone
  report queries show it without the app running; the live `Active → Overdue`
  flip itself is demonstrated by creating a fresh past-due rental during the
  demo; returned on-time; returned late; returned damaged; returned with a
  Lost line.
- Deposits: all four resolutions (Held, Full Refund, Partial Refund,
  Forfeited).
- Penalties: Resolved via Deposit Deduction, and Waived.
- Maintenance: multiple types and statuses, including one spawned from a
  damage assessment.
- Staff: an Administrator, an active Staff user, and an inactive Staff user
  (login-blocked), with **real bcrypt cost-10 hashes**; the plaintext demo
  credentials are documented in seed comments and the README, labeled
  local-development-only.

**[Assumption]** Publishing plaintext demo credentials is acceptable for a
locally deployed coursework database. **[Assumption]** No `Pending` penalty is
seeded: a Pending row belongs to a just-returned-late rental, and the demo
produces one live during the return workflow — showing the rule executing is
worth more than pre-baking its output.

## Consequences

Every report returns non-trivial rows on first run; the grader can log in
within a minute of `seed.sql`; every business rule has on-screen evidence.
The discipline: any new lifecycle state added later must also gain a seed row,
or it silently becomes an untested, undemonstrable path.

Rejected alternatives:
- **Minimal seed** — empty reports and a broken-looking demo on grading day.
- **Undocumented credentials** — bcrypt hashes are (correctly) irreversible,
  so the grader would be locked out of the system they're grading.
