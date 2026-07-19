# Defense Quiz

Forty-four questions to rehearse defending this project's architecture and code decisions, organized into five parts: (1) architecture and backend design, (2) data model, money, and the decisions register, (3) concurrency and correctness, (4) the standard panel bank, and (5) a weak-spot audit of the five questions to fear most. Numbering runs continuously 1–44 across all parts.

Answers are on a separate page: `docs/defense-quiz-answers.md`. Every answer there opens with a short first-person spoken lead before the full written rationale.

## Part 1 — Architecture and backend design

1. Why did you use a uniform 4-layer backend (routes → controllers → services → db) for every module instead of a simpler 2-layer MVC split?

2. Why did you choose session-cookie authentication over JWT for this project?

3. Why does this project's stack (Node/Express/MySQL/React) deviate from the original IM1 proposal's PHP stack, and what governs that decision?

4. Why hand-written parameterized SQL instead of an ORM, given this is a course graded partly on the schema?

5. Why hand-rolled validation helpers instead of express-validator or zod?

6. Why `dateStrings: true` and no JS `Date` objects anywhere in the codebase — and why does the schema mix DATE and DATETIME instead of using one type everywhere?

7. Why is the `sessions` table defined in `db/schema.sql` instead of letting `express-mysql-session` create it, and why is it the one lowercase table name in your schema?

8. Your five report queries live in `/db/queries/*.sql` as grader-runnable scripts, but the API clearly can't run those files directly. Why are there two copies instead of one?

9. Your README documents plaintext demo login credentials in a project that also hashes gov-IDs and passwords for privacy. Isn't that a contradiction?

## Part 2 — Data model, money, and the decisions register

10. Why are rental line-item subtotals frozen/snapshotted at checkout instead of computed live from the current daily rate?

11. Why record `checkout_condition` on every line item, when you already log condition at return?

12. How is a rental's bill calculated, and why doesn't a customer who returns three days late get charged for those extra days on the rental total?

13. D4 on receipt/agreement printing looks like it flipped: it was originally out of scope, then you built it anyway. What actually changed, and does that contradict your earlier no-hardware-integration decision?

14. Why does the late-penalty model use a `status` + `resolution_method` split instead of the original proposal's flat list of outcomes?

15. The daily penalty rate is stored in a `Settings` table instead of being a constant in your code. Why go through a database table for one number, and what does that cost you?

16. Walk me through what happens, end to end, when a rental comes back late — why does `status` always land on `Returned` instead of staying `Overdue`, and why can't a customer return half their gear?

17. How did you decide the FK `ON DELETE` policy per table (CASCADE vs. RESTRICT vs. SET NULL), and why does that choice matter specifically for financial records like deposits and penalties?

18. Why is the government ID stored as a masked last-4 plus a keyed HMAC hash instead of encrypting the full number at rest, and what does that hash actually enable?

19. `Customers.is_active` exists — where exactly is it enforced, and why in two places instead of one?

20. Answer 9 in the current quiz says "no separate replacement_value column exists." But `db/schema.sql` line 59 shows `Inventory.replacement_cost`. Which is it?

21. ADR-0019 makes the damage charge computed from `replacement_cost` on a priced unit — but D11 said that charge is "never auto-charged" and staff-overridable. Isn't that a contradiction?

22. Why does `Deposits` carry `uncovered_amount` and `uncovered_status` directly, instead of a proper `Customer_Charges` receivables table?

23. You shipped forfeiting a deposit on an Overdue rental, then reversed it. What broke?

24. You have D13 in the schema decisions and ADR-0013 titled "deposit derived from replacement cost" — is the deposit percentage-based now?

## Part 3 — Concurrency and correctness

25. Walk me through how checkout prevents two customers from double-booking the same physical inventory unit under concurrent requests.

26. Why is a rental's "Overdue" status computed lazily on read instead of by a background scheduler job?

27. Walk me through the markOverdue/return deadlock you found — what was actually happening under the hood?

28. You first recorded that deadlock as a deferred, ~5%, returns-only issue, then reversed the deferral. Why?

29. ADR-0016 widened a gate from just Lost lines to Lost-and-Damaged. What was the actual bug, and why weren't the two deferrals treated the same way?

30. After a return, staff have up to four things outstanding — damage, penalty, deposit, balance. Why is that a UI wizard instead of new server-enforced state, and what can it not do?

31. ADR-0017 gave up on stopping a deposit from resolving while its penalty is still `Pending`. ADR-0018 reverses that give-up one day later. What changed, and why not just leave it as ADR-0017 recorded it?

## Part 4 — Standard panel bank

32. Why these features and not more or fewer? Why not build the reservation workflow, or a customer portal, since the schema already half-supports them?

33. At 10x load, what's the first thing that breaks, and why is that acceptable for this project?

34. What personal data does this system hold, and what actually protects it?

35. What did you assume going in, and what breaks if any of those assumptions turn out to be wrong?

36. How does the system stop conflicting writes or orphaned records — walk me through it end to end?

37. How do you actually know the system works — what's the evidence?

38. If you rebuilt this from scratch, what would you do differently?

39. Explain this line/table for me — pick three artifacts and be ready.

## Part 5 — Weak-spot audit (the five questions to fear most)

These are deliberately adversarial. Each answer is honest first, polished second — a clean acknowledgment of the gap beats a defended one.

40. [WEAK SPOT] Your own ADR-0013 says the deposit should be derived from replacement cost by a per-category percentage. Why is `Inventory.deposit_amount` still a hand-typed number in the schema right now?

41. [WEAK SPOT] Your `Rentals.status` enum has `Reserved` and `Cancelled` values, and your seed data even has rows in those states. Show me the reservation workflow.

42. [WEAK SPOT] ADR-0009 quotes a single-statement UPDATE for the overdue flip. Is that the SQL that actually runs today?

43. [WEAK SPOT] A customer owes ₱45,000 and pays ₱20,000 today. Show me where that gets recorded.

44. [WEAK SPOT] Where does the HMAC key that hashes gov-IDs actually live, and what happens if it leaks or gets rotated?
