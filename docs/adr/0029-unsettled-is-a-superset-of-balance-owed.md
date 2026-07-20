# 0029: Unsettled is the superset; Balance owed is its escalation

- Status: **Superseded by [0033](0033-settlement-slices-are-disjoint-siblings.md)**
- Date: 2026-07-19
- Amends: 0022 (the settlement filter promotion stands; the three-way
  disjoint partition becomes a nested one)

> **Superseded 2026-07-20.** The Context below turns on Balance owed having
> been demoted to a secondary line on the Unsettled card. That card — and the
> whole summary layer — was deleted, and Balance owed became a section with
> its own count, so the superset no longer bought a headline for anything and
> only double-counted on screen. ADR-0033 restores the disjoint partition.

## Context

A Returned rental's money state was a disjoint three-way partition:
`unsettled` (deposit still Held), `balance_owed` (deposit resolved with an
Outstanding shortfall), `completed` (neither). The Rentals page restructure
demoted Balance owed from a co-equal stat card to a secondary line on the
Unsettled card — and under disjoint semantics those escalated rentals
would then appear in no card's headline, so the card row (Active + Overdue
+ Unsettled + Completed) would stop summing to all rentals. An audit
confirmed the two predicates cannot overlap on one row: a Held deposit's
`uncovered_status` is always NULL (written only by the resolve that moves
the deposit off Held — app-enforced, not schema-enforced).

## Options considered

- **Superset (chosen):** `unsettled` = Returned AND (deposit Held OR
  balance Outstanding) — "returned, not yet fully settled", matching the
  business definition; `balance_owed` stays a subset filter.
- **Keep disjoint:** no server change; adding any two slices stays safe;
  but the demoted escalation vanishes from every headline count.
- **Keep both cards:** preserves disjoint math on screen, but presents an
  escalation as a sibling — the exact misreading the restructure removes.

## Decision

`SETTLEMENT_CONDITIONS.unsettled` becomes the superset predicate (one
edit; list, count, summary, and the row-badge CASE all inherit it). The
badge CASE tests Outstanding before Held so escalated rows keep their
distinct "Balance owed" badge inside the Unsettled table. Now
Active + Overdue + Unsettled + Completed = all rentals, and
Unsettled ⊇ Balance owed is stated on the card as "N owe ₱X beyond
deposit".

## Consequences

The card row partitions the fleet; the escalation is visible in the
headline it belongs to; the Unsettled table doubles as the settlement
work queue with escalated rows badged. **Given up:** slice-additivity —
Unsettled + Balance owed now double-counts, so no surface may sum sibling
tabs; and "unsettled" no longer literally means "deposit still Held", a
reading existing docs/demos may assume. The invariant keeping the two
branches row-disjoint remains application logic; a CHECK
(`status <> 'Held' OR uncovered_status IS NULL`) is noted but not added.

## Generalizes to

**Escalation states nest; sibling states partition.** When one state is a
worse version of another (owes-beyond-deposit ⊂ awaiting-settlement),
model the filter as a superset with a subset drill-down, so top-level
categories keep partitioning the population. Does NOT hold when consumers
must sum categories to totals (accounting buckets, billing exports) —
there, keep partitions disjoint and present the rollup as its own derived
figure instead.
