# Section 2.6 — full-section replacement notes

`s26-access-security.html` replaces **the whole of §2.6** — the heading, `User Roles`,
Table 14 (renumbered, see below), `Authentication`, `Role-Based Access Control (RBAC)`
and `Data Privacy`. It is one paste; docx paragraphs **973–1021**.

Source of truth for the "before" text: `IM2 Final Documentation.docx` as saved
2026-07-10 17:28, read out of `word/document.xml`. Source of truth for the
*claims*: the `im2-main` tree, branch `main`.

---

## What changed, and what didn't

The brief was: **simplify Authentication / RBAC / Data Privacy, keep the content
the same**; then: include the first part so §2.6 is complete.

| Part | Treatment |
|---|---|
| `2.6` heading, `User Roles` prose | **Verbatim** — not simplified, not reworded. Proven by exact-substring check against the docx. |
| Table 14 | **Verbatim cells** (24/24 matched), renumbered to **Table 9** |
| `Authentication`, `RBAC`, `Data Privacy` | **Simplified prose**, all 64 claims preserved — inventory below |
| Both SQL blocks | **Byte-identical** (`-ceq`-verified against the docx, `<w:br/>` restored) |

Nothing was added. Nothing was removed.

---

## Correction: §2.6 *does* use bullets — an earlier check of mine was wrong

I previously reported "§2.6 uses no bullets, verified: no `numPr` in 973–1021."
**That verification was invalid.** It probed the wrong mechanism: these bullets come
from a paragraph *style*, `<w:pStyle w:val="ListBullet"/>`, not from direct
numbering (`numPr`). Absence of `numPr` proved nothing, and the check returned a
false clean. (Same lesson as `npx bpmnlint` silently exiting 0 — a checker that
cannot fail is not evidence.)

### And the bullets are broken in the document

Paragraphs 976 and 978 are `ListBullet`. Paragraphs 977 and 979 have **no style at
all** — yet they carry the second half of those same sentences:

| Para | Style | Text |
|---|---|---|
| 976 | `ListBullet` | "**Staff** may perform the day-to-day operational work of the shop: registering" |
| 977 | *(none)* | "customers, checking equipment in and out, … and managing inventory items and categories." |
| 978 | `ListBullet` | "**Administrator** has every Staff privilege plus access to functions that affect" |
| 979 | *(none)* | "the shop as a whole: viewing and exporting reports, … and deleting equipment categories." |

So as saved, each bullet **breaks mid-sentence** and its tail falls out of the list
onto an unbulleted paragraph — on the page, a bullet that stops at "registering"
followed by a stray line starting "customers,". Both are repaired here: one whole
bullet per role, `<b>Staff</b>` / `<b>Administrator</b>` lead-ins preserved exactly
as the docx bolds them.

**The words are untouched** — 976+977 and 978+979 are simply rejoined. Verified by
reconstructing each pair from the XML and asserting the joined string appears in the
new HTML verbatim.

---

## Table 14 is shipped as **Table 9**

Per the renumbering map in `README.md`: §2.4 shrinks from Tables 3–12 to 3–7, so
everything after moves up by five and §2.6's table becomes **Table 9**.
`s25-functional-requirements.html` already ships its caption as **Table 8** on the
same basis, so this matches the established precedent.

> **Consequence:** until §2.4 is pasted, the document briefly holds two "Table 9"s
> (the old §2.4 "Penalty detail" and this one). That is expected — the README's
> assembly order has you paste §2.4 and renumber in the same pass. If you would
> rather keep the old number for now, it is a one-word edit in the caption.

### Captions are italic, not bold — matching the document

All **26** `Table N.` captions in the docx are plain-weight **italic**, left-aligned
(audited, not assumed). This file matches that.

> Note the divergence: `s24`/`s25` set `caption { font-weight: bold; }` and no italic,
> which is *not* what the document does. Not fixed here — outside this brief.

---

## Font and headings

**Arial 12pt**, diverging deliberately from the other ch2 files. Verified three ways:
the docx `Normal` style is `w:ascii="Arial"` at `w:sz 24` (=12pt); §2.6's runs carry
Arial explicitly; and the rubric mandates *"Use Arial for font style and font size
12-point."*

> **Open defect elsewhere:** `s21`/`s23`/`s24`/`s25` all declare
> `"Times New Roman"`. Pasted with Keep Source Formatting they import the wrong font
> into a graded paper. One-line CSS fix in each — worth doing before assembly.

Heading sizes mirror the docx styles exactly: **Heading2 = Arial 13pt bold**
(`2.6 Access and Security Controls`), **Heading3 = Arial 12pt bold** (the four
subsection titles). No bottom rule — `s24`'s `h2 { border-bottom }` is an HTML-only
flourish that would paste into Word as a real paragraph border.

**Encoding: belt and braces.** `<meta charset="utf-8">` is declared, *and* both
em-dashes are written as `&mdash;`. The file contains **zero non-ASCII bytes**
(verified), so the paste survives even if the charset declaration is lost — the same
approach `s21`/`s23` take.

---

## Fact inventory — content parity for the three simplified subsections

`User Roles` needs no inventory: it is verbatim, proven by exact substring match.
For the simplified prose, forward check = every claim below appears in the new text;
reverse check = every new sentence traces to a claim below.

### Authentication — 22 claims

| # | Claim | Kept |
|---|---|---|
| A1 | Users sign in with a username and password | ✔ |
| A2 | Passwords never stored or compared in plaintext | ✔ |
| A3 | Hashed with bcrypt before being written to the database | ✔ |
| A4 | Login hashes the submitted password, compares to the stored hash | ✔ |
| A5 | A single deliberately generic error for unknown username / wrong password / deactivated account alike | ✔ |
| A6 | So a failure never reveals which of the three applies | ✔ |
| A7 | And never confirms a given username exists | ✔ |
| A8 | On success the server creates a server-side session | ✔ |
| A9 | Persisted in a MySQL-backed store, not trusted to the client | ✔ |
| A10 | Browser holds only an opaque session-identifier cookie | ✔ |
| A11 | `httpOnly` — inaccessible to page JavaScript | ✔ |
| A12 | Which closes off a common XSS attack path | ✔ |
| A13 | `sameSite: lax` — restricts cross-site sending | ✔ |
| A14 | `Secure` applied automatically whenever the connection is encrypted (TLS) | ✔ |
| A15 | So credentials are never sent unprotected behind HTTPS | ✔ |
| A16 | Sessions expire after a bounded period | ✔ |
| A17 | Logout destroys the session server-side, invalidating rather than discarding client-side | ✔ |
| A18 | A deactivated account cannot authenticate even with the correct password | ✔ |
| A19 | The active flag is checked every login and blocks session creation | ✔ |
| A20 | A signed-in user may change their own password at any time, confirming the current one first | ✔ |
| A21 | Rejected if the current password does not match | ✔ |
| A22 | The new password is hashed with the same bcrypt process | ✔ |

### RBAC — 26 claims

| # | Claim | Kept |
|---|---|---|
| R1 | Enforced at the application layer | ✔ |
| R2 | A middleware chain every request passes before business logic | ✔ |
| R3 | Auth guard rejects a missing session with `401 Unauthorized` | ✔ |
| R4 | Admin-only endpoints add a second role guard behind the first | ✔ |
| R5 | It inspects the role stored in the session | ✔ |
| R6 | Rejects non-`Administrator` with `403 Forbidden` | ✔ |
| R7 | Guard attached to the route → runs identically for any client or tool | ✔ |
| R8 | No way to reach a protected action by skipping a browser screen | ✔ |
| R9 | The role is a column on the staff-account table | ✔ |
| R10 | The `ENUM` constrains `role` to exactly two values | ✔ |
| R11 | The database itself rejects anything outside `Staff` / `Administrator` | ✔ |
| R12 | At login the account is looked up with a parameterized query | ✔ |
| R13 | Username never concatenated into SQL, only bound as a placeholder | ✔ |
| R14 | Which prevents SQL injection | ✔ |
| R15 | All other statements follow the same parameterized discipline | ✔ |
| R16 | The role from the lookup is copied into the server-side session | ✔ |
| R17 | That copy is what every subsequent role guard checks | ✔ |
| R18 | The client never supplies and cannot alter its own role | ✔ |
| R19 | Privileges enforced in the app layer against the `role` column | ✔ |
| R20 | Rather than separate MySQL accounts + `GRANT` per role | ✔ |
| R21 | The app connects via a single pooled connection identity | ✔ |
| R22 | The appropriate model for one deployed app serving all users via its own sessions | ✔ |
| R23 | The DB need not distinguish staff at connection level — the app already does, before any query | ✔ |
| R24 | The DB still enforces integrity independently of these access checks | ✔ |
| R25 | Via PK/FK, `UNIQUE` and `CHECK` constraints, and typed columns | ✔ |
| R26 | So correctness does not depend solely on the app behaving correctly | ✔ |

### Data Privacy — 16 claims

| # | Claim | Kept |
|---|---|---|
| D1 | Customer government ID stored masked only | ✔ |
| D2 | ID type + last four characters | ✔ |
| D3 | Plus a keyed one-way hash of the full number, solely to detect duplicate registrations | ✔ |
| D4 | The full ID number is never written to the database | ✔ |
| D5 | And never appears in server logs | ✔ |
| D6 | Discarded in memory immediately after mask + hash are derived | ✔ |
| D7 | Follows the data-minimization principle of the Data Privacy Act of 2012 (RA 10173) | ✔ |
| D8 | Only the minimum info needed for operations + duplicate detection is retained | ✔ |
| D9 | The complete number is never persisted anywhere | ✔ |
| D10 | Password hashes are subject to the same discipline | ✔ |
| D11 | Written/read as needed for authentication | ✔ |
| D12 | But never included in log output | ✔ |
| D13 | Server error responses are scrubbed before reaching the client | ✔ |
| D14 | A failure returns a generic JSON error + an appropriate HTTP status code | ✔ |
| D15 | Never the SQL statement, error code, or stack trace | ✔ |
| D16 | So internal database structure cannot be inferred from a failure | ✔ |

**Reverse check — the one structural addition.** The new Authentication paragraph
says the cookie *"carries three markings"* before naming them. The count is a
connective summary, not a new claim: the original marks exactly three
(`httpOnly`, `sameSite: lax`, `Secure`). No other new-text sentence lacks a source
claim above.

---

## The other formatting fix: 28 literal backticks

The prose contained **28 literal backtick characters** — real text, in plain Arial
runs with no code styling. Unrendered markdown, visible to a reader as stray
punctuation. They account for exactly 14 terms, and the count reconciles:

| docx para | Terms in backticks | Backticks |
|---|---|---|
| 1009 | `httpOnly`, `sameSite: lax`, `Secure` | 6 |
| 1012 | `401 Unauthorized`, `403 Forbidden`, `Administrator` | 6 |
| 1015 | `role`, `ENUM`, `Staff`, `Administrator` | 8 |
| 1018 | `role`, `GRANT`, `UNIQUE`, `CHECK` | 8 |
| | **14 terms** | **28** |

Each is now a real `<code>` span (Courier New), the convention §2.4 already uses for
inline SQL identifiers. **The words are unchanged.**

---

## What "simplify" did

Sentence structure only, in the three named subsections:

- Long chains split at em-dashes and semicolons.
- Inline parentheticals promoted to their own short sentences — this is what
  unpacked the worst paragraph, the cookie one (~105 words, three nested
  parentheticals, now eight short sentences).
- Claim first, justification second.
- Every technical term, flag name, status code, and number carried over exactly.

**Readability improved more than length dropped.** The facts are dense and parity
forbids cutting, so the win is long sentences becoming short ones at similar word
count. Shorter was a side effect, not the goal.

---

## How to paste it

1. Open `s26-access-security.html` in a browser → Select All → Copy.
2. In Word, select **the whole of §2.6** — from the `2.6 Access and Security
   Controls` heading through the end of `Data Privacy`, stopping before
   `2.7 Project Schedule`. This includes the old Table 14; it is replaced.
3. Paste.

### Check afterwards

- **Heading styles.** Re-apply Word's **Heading 2** to `2.6 Access and Security
  Controls` and **Heading 3** to `User Roles`, `Authentication`,
  `Role-Based Access Control (RBAC)`, `Data Privacy` if the paste landed them as
  plain text. This matters: the document's TOC field is `TOC \o "1-3"`, so it is
  built from those styles. **The TOC currently has zero generated entries** — it has
  never been updated. It needs a right-click → Update Field before submission, and
  that only works if the headings carry real Heading styles.
- The pasted text is **Arial**, not Times New Roman.
- Both bullets read as **one whole sentence each**, with no orphan line after them.
- The table has its borders and the grey (`D9D9D9`) header row, and spans the text
  width.
- The caption reads **Table 9** and is *italic*, not bold. Renumber the rest of the
  document per the README map.
- Both SQL blocks kept their line breaks and are still Courier New.
- No backticks remain anywhere in §2.6.

> **Watch Word's autoformat.** It silently ate the `*` in Table 2's
> `penalty_amount` cell (`README.md` §3) — the same class of bug. Nothing here uses
> `*` or `_`, so the risk is low, but re-read the section after pasting rather than
> trusting it.

---

## Deferred — real, and genuinely absent from §2.6

Not added, because the brief was explicit that content stays the same. Recorded so
they are not lost. §2.6 today says nothing about:

- **The last-active-Administrator lock.** `staff.service.js:101-109` refuses to
  demote or deactivate the final active admin — `AppError(422, 'At least one active
  Administrator must remain')` — guarded under a row lock in
  `db/staffUsers.js:141-143`:
  ```sql
  SELECT staff_id FROM Staff_Users WHERE role = 'Administrator' AND is_active = 1 FOR UPDATE
  ```
- **The self-demotion guard** — `staff.service.js:123-125`, *"You cannot change your
  own role"* (422).
- **The self-deactivation guard** — `staff.service.js:163-165`, *"You cannot
  deactivate your own account"* (422).
- **Role is snapshotted into the session at login and never refreshed** — a role
  change does not take effect until the user logs in again (up to the 12h cookie
  `maxAge`).
- **Client-side gating is cosmetic only** — `RequireAdmin.jsx` says so in its own
  comment; the server middleware is the real enforcement.

The rubric's §2.6 bullet asks for *"sample SQL for role-based access or privileges"*.
That `FOR UPDATE` lock is a stronger answer to it than the DDL currently carrying
that weight, and it is the best defense material in the module. Worth a follow-up
pass if you want §2.6 to go deeper.
