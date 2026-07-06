-- =====================================================================
--  Report 5: Penalty Collection Report  (PRD §5.12 #5)
--  Penalties assessed in a date range, broken down by status
--  (Pending / Resolved / Waived) and, when Resolved, by
--  resolution_method (Deposit Deduction / Separate Payment).
--  Two result sets: (1) penalty detail, (2) status+method rollup.
--
--  Standalone: set @start_date / @end_date then run both SELECTs.
-- =====================================================================
SET @start_date = '2026-05-01';
SET @end_date   = '2026-07-31';

-- (1) Penalty detail
SELECT
  lp.penalty_id,
  r.rental_id,
  CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
  lp.days_overdue,
  lp.daily_penalty_rate,
  lp.penalty_amount,
  lp.status,
  lp.resolution_method,
  lp.assessed_at
FROM Late_Penalties lp
JOIN Rentals r   ON r.rental_id = lp.rental_id
JOIN Customers c ON c.customer_id = r.customer_id
WHERE lp.assessed_at >= @start_date
  AND lp.assessed_at <  DATE_ADD(@end_date, INTERVAL 1 DAY)
ORDER BY lp.assessed_at;

-- (2) Rollup by status + resolution method
SELECT
  lp.status,
  lp.resolution_method,
  COUNT(*)                    AS penalty_count,
  SUM(lp.penalty_amount)      AS total_penalty_amount
FROM Late_Penalties lp
WHERE lp.assessed_at >= @start_date
  AND lp.assessed_at <  DATE_ADD(@end_date, INTERVAL 1 DAY)
GROUP BY lp.status, lp.resolution_method
ORDER BY lp.status, lp.resolution_method;
