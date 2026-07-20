# IM2 Finals Docs — update changelist (2026-07-20)

Maps every stale part of `docs/IM2 Finals Docs.pdf` to its correction and the
source file to paste from. **The PDF is the stale artifact; the source of truth is
the code** (`db/schema.sql` + `docs/adr/*` + the running app). The `ch2/` folder
was already rebuilt newer than the PDF; `ch1/` is new this pass.

Legend: **[paste]** = replace from a source file · **[manual]** = you regenerate
an image / re-export · **[HELD]** = maintenance carve-out, do after the parallel
maintenance-page session lands.

---

## Chapter 1 — Introduction  →  paste from `docs/ch1/`

| PDF section (page) | What's stale | Correct now | Action |
|---|---|---|---|
| §1.1 Rationale (p.2) | nothing | — | **[paste]** `ch1/s11-rationale.html` (verbatim; keeps citations intact) |
| §1.2.1 General Objectives (p.3) | omits maintenance + damage assessment from the coverage sentence | add both | **[paste]** `ch1/s12-objectives.html` |
| §1.2.2 Specific Objectives (pp.3–4) | lists **10 tables**; "replacement value"; implies a stored per-unit deposit; old reports line | **11 tables** (+`Maintenance_Events`); replacement **cost** required, deposit **derived**; damage charge tiered + voidable; uncovered balance; admin-waive; current reports | **[paste]** `ch1/s12-objectives.html` |
| §1.3.1 Scope (pp.5–6) | "**10 normalized tables**"; "replacement value"; "summary of maintenance costs / penalty collecting" (old 5 reports) | **eleven** domain tables + settings; replacement cost + derived deposit; current report set incl. **Revenue**; admin-configurable default deposit rate | **[paste]** `ch1/s13-scope-limitations.html` |
| §1.3.2 Limitations (p.6) | fine, but silent on reservations / payment gateway | + no advance reservations / booking channel (ADR-0023); explicit "no online payment gateway" | **[paste]** `ch1/s13-scope-limitations.html` |

Chapter 1 has no tables/figures → **no renumbering**.

---

## Chapter 2 — Analysis and Design  →  mostly already current in `docs/ch2/`

| PDF section (page) | Status | Action |
|---|---|---|
| §2.1 Business Process + Figs 1–2 (pp.7–9) | ch2 already corrected (inline customer create, Lost→Retired, total-loss refused repair, uncovered-balance strand) | **[paste]** `ch2/s21-business-process.html`; insert `fig1`/`fig2` SVGs |
| §2.2 Users (p.10) | says "**five reports** (… equipment utilization … maintenance cost …)" | reword to the four-question set (rental history, equipment performance, recovery, revenue). No dedicated ch2 file — **edit in place** or fold into the §2.2 paste; matches `ch2/s25` Operational Reports row |
| §2.3 ERD + Table 2 (p.11) | "**ten domain tables**"; Fig 3 image missing `Maintenance_Events` | **[paste]** `ch2/s23-erd-section.html` (says "eleven"); **[manual]** regenerate `erd.svg`/`erd.png` from `ch2/erd.mmd` at mermaid.live — the committed exports are stale |
| §2.4 SQL Queries, Tables 3–7 (pp.12–17) | current (5 queries, captured 2026-07-16) | **[paste]** `ch2/s24-queries.html` |
| §2.5 Functional Requirements (pp.18–22) | ch2 current; this pass added **Assessment Void** + admin-waive clause + replacement-cost wording | **[paste]** `ch2/s25-functional-requirements.html` (now Table 8) |
| §2.6 Access & Security + Table 9 (pp.23–25) | ch2 current; this pass added the **waive/void** admin row + admin bullet | **[paste]** `ch2/s26-access-security.html` (Table 9) |
| §2.7 Project Schedule, Fig 4 (p.26) | Gantt labels say "**Back-end (PHP/MVC)**" and "**Front-end (HTML/CSS/JS)**" — contradicts the React/Node/Express stack stated everywhere else; also a **duplicated** "Requirements Gathering & Analysis" row | **[manual]** regenerate the Gantt image: relabel back-end → Node.js/Express, front-end → React, and fix the duplicate row |
| §2.8 User Interface, Figs 5–19 (pp.27–41) | most screenshots current; **Fig 16 Reports** shows old "Equipment Utilization" tab + caption "five reports" | **[manual]** re-caption Fig 16 to the current reports; re-capture if the tab labels differ after the UI session |

### Chapter 2 renumbering (from `ch2/README.md`, still applies)

§2.4 shrank from Tables 3–12 to 3–7, so **everything from §2.5 shifts up by five**:
FR table 13→**8**, Role table 14→**9**, appendix dictionaries 15–25→**10–20**,
Demo accounts 26→**21**. Figures 1–3 keep their numbers.

---

## Maintenance carve-out — **[HELD]** until the parallel maintenance-page session lands

Owner decision: hold page/UI only; the shipped maintenance **schema** is reflected
now. After that session completes, re-verify:

- `ch2/s25` **Maintenance Log Creation** + **Maintenance Status Tracking** rows
  (currently the shipped six-stage pipeline + estimated/actual cost).
- The ERD's **`Maintenance_Logs`** columns/enum and the **`Maintenance_Events`**
  box (schema is shipped; confirm no further change).
- `ch1/s12` + `ch1/s13` **Maintenance_Logs / Maintenance_Events** bullets (kept
  high-level and flagged).
- **Fig 15 Maintenance** screenshot — still shows the old 3-stage
  (Scheduled/In Progress/Completed) view; re-capture after the page settles.
- **Equipment Performance** report's maintenance-cost / Net semantics (Reports
  page, in scope, but downstream of maintenance-cost data).

---

## Manual steps summary (not doable as text edits here)

1. Assemble the Word/PDF from the sources above.
2. Regenerate `erd.svg` + `erd.png` from `ch2/erd.mmd` (mermaid.live) — adds
   `Maintenance_Events`.
3. Regenerate the **Gantt** image (Fig 4): fix PHP/MVC + HTML/CSS/JS labels and
   the duplicated row.
4. Re-caption / re-capture **Fig 16** (Reports) and, after the maintenance session,
   **Fig 15** (Maintenance).
5. On paste, watch Word autoformat eating the `*` in the `penalty_amount` cell
   (see `ch2/README.md` §3).

## Notes on things that were NOT changed (verified)

- **Fonts** are already Arial 12pt in every ch2 file — the older "still Times New
  Roman" note is stale. No font fix needed.
- **Report tab labels** left at the stable ADR-0034 four-question framing;
  `Reports.jsx` is in the dirty tree and its tab labels are owned by the parallel
  UI session.
