-- =====================================================================
--  Report 3: Deposit Summary Report  (PRD §5.12 #3)
--  Deposit totals by status (Held / Full Refund / Partial Refund /
--  Forfeited) for rentals checked out in a date range.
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
  SUM(d.amount - COALESCE(d.refund_amount, 0)) AS total_retained_amount
FROM Deposits d
JOIN Rentals r ON r.rental_id = d.rental_id
WHERE r.rental_date >= @start_date
  AND r.rental_date <  DATE_ADD(@end_date, INTERVAL 1 DAY)
GROUP BY d.status
ORDER BY d.status;
