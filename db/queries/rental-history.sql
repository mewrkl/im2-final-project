-- =====================================================================
--  Report 1: Rental History Report  (PRD §5.12 #1)
--  All rentals in a date range: customer, staff, expected duration,
--  status, and the associated deposit resolution.
--
--  Standalone: set @start_date / @end_date then run the SELECT below.
-- =====================================================================
SET @start_date = '2026-05-01';
SET @end_date   = '2026-07-31';

SELECT
  r.rental_id,
  CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
  s.full_name                            AS staff_name,
  r.rental_date,
  r.expected_return_date,
  r.actual_return_date,
  DATEDIFF(r.expected_return_date, DATE(r.rental_date)) AS expected_duration_days,
  r.status,
  r.total_amount,
  d.status        AS deposit_status,
  d.amount        AS deposit_amount,
  d.refund_amount AS deposit_refund_amount
FROM Rentals r
JOIN Customers  c ON c.customer_id = r.customer_id
JOIN Staff_Users s ON s.staff_id   = r.staff_id
LEFT JOIN Deposits d ON d.rental_id = r.rental_id
WHERE r.rental_date >= @start_date
  AND r.rental_date <  DATE_ADD(@end_date, INTERVAL 1 DAY)
ORDER BY r.rental_date;
