-- =====================================================================
--  Report 2: Equipment Utilization Report  (PRD §5.12 #2)
--  Rental frequency per unit AND per category, within a date range.
--  Two result sets: (1) per inventory unit, (2) per category rollup.
--  Units/categories with zero rentals in the period still appear
--  (LEFT JOIN with the date filter moved into the join condition).
--
--  Standalone: set @start_date / @end_date then run both SELECTs.
-- =====================================================================
SET @start_date = '2026-05-01';
SET @end_date   = '2026-07-31';

-- (1) Per unit
SELECT
  i.inventory_id,
  i.serial_number,
  i.model,
  ec.name AS category,
  COUNT(ri.rental_item_id)          AS times_rented,
  COALESCE(SUM(ri.line_subtotal),0) AS revenue
FROM Inventory i
JOIN Equipment_Categories ec ON ec.category_id = i.category_id
LEFT JOIN (
  Rental_Items ri
  JOIN Rentals r
    ON r.rental_id = ri.rental_id
   AND r.rental_date >= @start_date
   AND r.rental_date <  DATE_ADD(@end_date, INTERVAL 1 DAY)
) ON ri.inventory_id = i.inventory_id
GROUP BY i.inventory_id, i.serial_number, i.model, ec.name
ORDER BY times_rented DESC, i.inventory_id;

-- (2) Per category rollup
SELECT
  ec.category_id,
  ec.name AS category,
  COUNT(ri.rental_item_id)          AS times_rented,
  COALESCE(SUM(ri.line_subtotal),0) AS revenue
FROM Equipment_Categories ec
LEFT JOIN Inventory i ON i.category_id = ec.category_id
LEFT JOIN (
  Rental_Items ri
  JOIN Rentals r
    ON r.rental_id = ri.rental_id
   AND r.rental_date >= @start_date
   AND r.rental_date <  DATE_ADD(@end_date, INTERVAL 1 DAY)
) ON ri.inventory_id = i.inventory_id
GROUP BY ec.category_id, ec.name
ORDER BY times_rented DESC;
