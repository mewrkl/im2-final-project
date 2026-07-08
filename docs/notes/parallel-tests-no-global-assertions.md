# Parallel test files share one DB — never assert global counts or exact global lists

Vitest runs the server test files in parallel against the same live database.
Any assertion about the *whole* contents of a table or an unscoped list
endpoint — exact row counts, `toEqual([...ids])` on the full response, or
`body[0]` picks on unscoped lists — is a race waiting to happen: another
file's fixtures can transiently add or flip rows at any moment.

## What happened

This class of flake has now fired twice:

1. The rentals suite originally asserted exact global rental lists; the
   damage suite's checkout-driven fixtures broke them (fixed by scoping the
   assertions to the suite's own units).
2. The deposits suite asserted "the Held view is exactly deposits 1 and 2"
   and the penalties suite asserted exact penalty counts; the reports suite's
   checkout/return fixtures (each checkout creates a Held deposit, each late
   return a Pending penalty) made the full suite fail intermittently
   (~40% of runs). The inventory suite's "exactly one Under Maintenance /
   exactly one Retired unit" assertions carried the same latent race against
   the maintenance, damage, and rentals suites.

The failures are intermittent and the failing test names look unrelated to
the change that exposed them — expensive to diagnose after the fact.

## Rule

- Assert **presence by id/serial** plus the field values of those specific
  rows, never the total length of an unscoped response.
- Preserve filter-correctness with `every(row => row.matchesFilter)`, which
  stays true under any concurrent row count.
- Preserve ordering checks as *relative* order between known ids, or as a
  sortedness invariant over whatever rows come back.
- Exact counts/lists are fine only when scoped to rows no other test file
  ever creates or mutates (a suite's own fixtures, or seed rows with a
  unique filter such as a one-off status or a unique search term). When
  relying on a seed row's state (e.g. "unit 13 is Retired"), first confirm
  no other suite flips it even transiently.
- Aggregate-report tests: give fixtures a narrow, far-past date window no
  other file uses — inside that window, aggregates are effectively private
  and exactly assertable.

New suites that drive real checkout/return endpoints create Held deposits,
Pending penalties, and availability flips as unavoidable side effects — audit
existing suites for these patterns whenever a new suite starts doing that.
