# ADR-0000: Record architecture decisions as ADRs

- **Status:** Accepted
- **Date:** 2026-07-07
- **Related:** PRD Appendix (decision register D1–D10, assumptions A1–A7)

## Context

This is a graded course project: the teacher must be able to ask "why?" about
any technical choice and get a written, dated answer. The PRD's Appendix
already registers *product* decisions (D1–D10) and assumptions (A1–A7) — what
the system does. Technical decisions — how it is built (auth mechanism,
layering, error handling, locking, date policy) — had no home.

## Decision

Every non-obvious technical or architectural choice gets a numbered ADR in
`docs/adr/`, using `template.md` (Nygard-lite: Context / Decision /
Consequences). Files are named `NNNN-kebab-title.md` and never renumbered; a
reversed decision is superseded by a new ADR, not edited away.

Division of labor: the **PRD register** stays the home for product-behavior
decisions; **ADRs** are the home for technical ones. ADRs cite D/A tags
(`Related:`) instead of restating them.

## Consequences

Every viva "why?" has exactly one address, and the trail shows decisions were
made deliberately, not by accident. Costs a little writing discipline per
decision.

Rejected alternatives:
- **Full MADR template** — more fields (drivers, options matrices) than a
  coursework decision needs; the overhead discourages writing ADRs at all.
- **Decisions as code comments** — not discoverable, not dated, scattered.
- **Everything in the PRD** — mixes product scope with technical rationale and
  bloats the document graders read for requirements.
