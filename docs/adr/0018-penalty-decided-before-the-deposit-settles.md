# ADR-0018: The penalty must be decided before the deposit settles

- **Status:** Accepted — reverses a give-up recorded in ADR-0017
- **Date:** 2026-07-16
- **Related:** ADR-0007 (frozen financial snapshots), ADR-0016 (the unassessed-line
  gate), ADR-0017 (guided settlement, not enforced ordering), D2 (penalty status +
  resolution_method)

## Context

ADR-0017 recorded, in its give-ups, that nothing on the server stops a deposit
resolving while its penalty is still `Pending`. The wizard walks Penalty before
Deposit, but `RentalDetail` keeps every action independently reachable, so the
ordering was a suggestion. This closes that hole.

The defect is not cosmetic. `getSuggestion`'s join counts a penalty that is
`Pending` **or** `Resolved` via `Deposit Deduction` — a Pending penalty is already
deducted from the suggested refund. So settling the deposit first and waiving the
penalty afterwards hands the customer a refund reduced by a penalty that no longer
exists. And there is no way back: deposit resolution is terminal (ADR-0007 freezes
`refund_amount` and `uncovered_amount` at settlement), so the customer is simply
short, permanently, with the records showing a waived penalty and a refund that
still reflects it.

The seed was checked before changing anything: no `Held` deposit has a `Pending`
penalty — every seeded penalty is already `Resolved` or `Waived` — so no existing
deposit becomes unresolvable.

## Options considered

- **Leave it as ADR-0017 recorded.** Costs nothing; the wizard already leads staff
  through the right order, and the hub is the expert path. But it leaves a money
  bug reachable by two clicks from a screen staff use daily.
- **Warn in the UI.** Names the pending penalty at the moment of settling without
  blocking. No server change — but the same objection as ADR-0016's warn-only
  option: the consequence is unrecoverable and the warning fires when staff are
  most rushed.
- **Stop counting a Pending penalty in `getSuggestion`.** Removes the wrong number
  at its source. But it makes the suggestion lie in the ordinary case — the penalty
  usually *is* going to be deducted — and the read-only suggestion endpoint is
  called precisely while the penalty is Pending, which is when staff need to see
  what it will cost.
- **Gate resolution on the penalty being decided.** Mirrors ADR-0016's gate in shape
  and position: inside the transaction, after the rental-state guard, before the
  suggestion is computed.

## Decision

Gate it. `resolve` refuses with a 422 naming the amount while the rental carries a
`Pending` penalty; the message tells staff to resolve or waive it first, and why.
`getSuggestion`'s `Pending` branch is deliberately **kept** — it is still live and
still correct for the read-only suggestion endpoint, which exists to answer "what
will this cost?" while the penalty is undecided. Only resolve-time is gated.

**Why this gate is cheap where ADR-0016's was expensive.** The damage gate can force
staff to invent a number they do not have — a repair quote that has not arrived.
This one asks for nothing external: a penalty is collect-or-waive, and both answers
are always available at the counter. So the objection that made full ordering
unattractive in ADR-0017 does not apply here, which is why that give-up is reversed
rather than restated.

## Consequences

The one ordering that silently loses the customer money is now impossible, from the
hub as well as the wizard. The wizard's existing order needed no change — it already
built Penalty before Deposit and made Skip *leave* rather than advance, for exactly
this reason. The client needed no change either: the 422 renders in the deposit
form's existing alert, so the refusal is loud, not silent.

**What was given up.** ADR-0017's central claim — that the flow is guided, not
gated — is now narrower and must be stated honestly: settlement is guided *except*
where a bad order destroys money, and there are now two such places (ADR-0016's
unassessed lines and this). "Settle the deposit now, decide the penalty later" was a
legal combination and is no longer available; a staffer who wants to hand back the
deposit and think about the penalty over the weekend must waive it or record it as a
separate payment first. That is a real loss of flexibility, accepted because the
alternative is an unrecoverable under-refund.

Three test fixtures that used a `Pending` penalty on rental 8 purely as a *charge
source* now insert it `Resolved` + `Deposit Deduction`. `getSuggestion` counts the
two identically, so every peso figure they assert is unchanged — the fixtures were
switched rather than the gate weakened, which is the point: they were never testing
the penalty's state, only that charges are honoured.

## Rejected alternatives

- **Leave it (ADR-0017's position).** Rejected once the cost was traced end to end:
  it is not a mis-ordering, it is an unrecoverable under-refund, and nothing outside
  the wizard hinted at the order.
- **Warn but allow.** Rejected for ADR-0016's reason — an unrecoverable consequence
  deserves a refusal, not a warning.
- **Drop the `Pending` branch from `getSuggestion`.** Rejected: it would make the
  suggestion wrong in the common case and blind the very endpoint that exists to
  price an undecided penalty.
