# Chapter 1 rebuild — what's here and how to use it

Working folder for the **Chapter 1** replacements (Introduction: Rationale,
Objectives, Scope & Limitation). It mirrors the `../ch2/` folder's conventions.
Nothing here is submitted as-is: each `.html` gets opened in a browser, Select
All, Copy, pasted into the `.docx`.

**Source of truth is the code, not the PDF.** `docs/IM2 Finals Docs.pdf` is the
stale artifact being updated; the authoritative facts are `db/schema.sql`, the
ADRs under `docs/adr/`, and the running app. (This reverses the usual assumption:
the `ch2/` folder is already *newer* than the PDF.)

---

## Files

| File | Purpose |
|---|---|
| `s11-rationale.html` | §1.1 Rationale — paste into Word |
| `s11-notes.md` | Change notes (no factual change; carried forward) |
| `s12-objectives.html` | §1.2 Objectives (General + Specific) — paste into Word |
| `s12-notes.md` | Row-by-row change log with ADR + `file:line` evidence |
| `s13-scope-limitations.html` | §1.3 Scope and Limitation — paste into Word |
| `s13-notes.md` | Change log with evidence |

## House style (matches ch2)

- Every `.html` declares `<meta charset="utf-8">`; non-ASCII is written as HTML
  entities (`&amp;`, `&mdash;`) so nothing turns into mojibake on paste.
- **Arial 12pt** throughout (rubric). The `overused-font` design hook flags Arial
  on every file — that is a deliberate, rubric-mandated false positive; do not
  "fix" it.
- No ADR numbers, file paths, or decision codes in the HTML — those live in the
  `-notes.md` files only.

## What changed vs the PDF (headline)

- **Table count 10 → 11** (added `Maintenance_Events`, ADR-0025).
- **Inventory:** deposit is *derived* from replacement cost, not stored; replacement
  cost is required (ADR-0013 / ADR-0035).
- **Damage:** charge computed by severity tier; assessments are voidable by an
  admin (ADR-0019 / ADR-0031).
- **Deposits:** uncovered-balance capability (ADR-0012).
- **Penalties:** admin-only waive with reason (ADR-0030).
- **Reports:** old five-report list → current four-question set incl. Revenue
  (ADR-0034).
- **Limitations:** no advance reservations / booking channel (ADR-0023).

Full per-line evidence is in the three `-notes.md` files. A section-by-section map
of the whole PDF (both chapters) is in `../PDF-UPDATE-CHANGELIST.md`.

## Maintenance carve-out (owner decision: hold page/UI only)

Maintenance **schema** is reflected here (so the count is 11 and the tables are
listed). Maintenance **page/UI** wording is held pending a parallel session that
is editing the maintenance page. The Maintenance_Logs / Maintenance_Events bullets
are flagged in the notes for re-verification once that session lands.

## Assembly (in Word, by you)

1. **1.1** — paste `s11-rationale.html`, replacing §1.1.
2. **1.2** — paste `s12-objectives.html`, replacing §1.2 (General + Specific).
3. **1.3** — paste `s13-scope-limitations.html`, replacing §1.3 (Scope +
   Limitations).

Chapter 1 has no tables or figures, so there is no renumbering to do (unlike
Chapter 2). Confirm the running text near the Objectives/Scope still reads well
against the surrounding prose after paste.
