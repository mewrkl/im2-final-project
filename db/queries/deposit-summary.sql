-- =====================================================================
--  Report 3: Deposit Summary Report  (PRD §5.12 #3)
--  Deposit totals by status (Held / Full Refund / Partial Refund /
--  Forfeited) for rentals checked out in a date range.
--
--  The last two columns answer what the deposit alone cannot: when penalty +
--  damage charges outrun the deposit, forfeiting it still leaves a balance the
--  customer owes (D12). total_uncovered_amount is everything that was ever
--  short; still_outstanding_amount is what has not since been paid or written
--  off -- i.e. what the shop is still chasing.
--
--  Standalone: set @start_date / @end_date then run the SELECT below.
-- =====================================================================
SET @start_date = '2026-05-01';
SET @end_date   = '2026-07-31';

SELECT
  d.status,
  COUNT(*)                            AS deposit_count,
  SUM(d.amount)                       AS total_held_amount,
  SUM(COALESCE(d.refund_amount, 0))   AS total_refunded_amount,
  SUM(d.amount - COALESCE(d.refund_amount, 0)) AS total_retained_amount,
  SUM(COALESCE(d.uncovered_amount, 0)) AS total_uncovered_amount,
  SUM(CASE WHEN d.uncovered_status = 'Outstanding'
           THEN d.uncovered_amount ELSE 0 END) AS still_outstanding_amount
FROM Deposits d
JOIN Rentals r ON r.rental_id = d.rental_id
WHERE r.rental_date >= @start_date
  AND r.rental_date <  DATE_ADD(@end_date, INTERVAL 1 DAY)
GROUP BY d.status
ORDER BY d.status;
