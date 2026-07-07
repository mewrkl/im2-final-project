# Test date payloads must build on the local calendar, not UTC

Any test that builds a `YYYY-MM-DD` request payload compared against MySQL's
`CURDATE()`/`NOW()` must build that date on the **local** calendar
(`getDate()`/`getMonth()`/`getFullYear()`), never the UTC calendar
(`getUTCDate()`/`toISOString()`). MySQL's `CURDATE()`/`NOW()` use the DB
server's local clock, not UTC.

## What happened

`server/test/rentals.test.js`'s `isoDate(offsetDays)` helper built dates with
`setUTCDate` + `toISOString().slice(0, 10)`. On a server running in a
UTC+8 timezone (Philippines), the UTC calendar is one day behind the local
calendar for the whole 00:00-08:00 local window. During that window,
`isoDate(0)` produced *yesterday's* date, which failed checkout's
`expected_return_date >= CURDATE()` precheck (400 instead of 201), and
`isoDate(3)` produced a date one day short, shorting the expected line-item
day count (and therefore the expected total) by one day's rate per unit.
This was a time-of-day-dependent flake, not a one-time bug — it reproduced
deterministically inside that window and passed outside it.

## Fix

Build test date payloads on the local calendar:

```js
function isoDate(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
```
