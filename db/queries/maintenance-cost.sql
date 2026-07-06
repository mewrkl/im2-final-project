-- =====================================================================
--  Report 4: Maintenance Cost Report  (PRD §5.12 #4)
--  Cumulative maintenance cost per unit and per category, within a
--  date range (filtered by when the maintenance actually happened:
--  completed_at, falling back to started_at, falling back to
--  created_at for a log that has neither -- e.g. still Scheduled).
--  Two result sets: (1) per inventory unit, (2) per category rollup.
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
  COUNT(ml.maintenance_id)          AS log_count,
  COALESCE(SUM(ml.cost), 0)         AS total_cost
FROM Inventory i
JOIN Equipment_Categories ec ON ec.category_id = i.category_id
LEFT JOIN Maintenance_Logs ml ON ml.inventory_id = i.inventory_id
  AND COALESCE(ml.completed_at, ml.started_at, ml.created_at) >= @start_date
  AND COALESCE(ml.completed_at, ml.started_at, ml.created_at) <  DATE_ADD(@end_date, INTERVAL 1 DAY)
GROUP BY i.inventory_id, i.serial_number, i.model, ec.name
ORDER BY total_cost DESC, i.inventory_id;

-- (2) Per category rollup
SELECT
  ec.category_id,
  ec.name AS category,
  COUNT(ml.maintenance_id)  AS log_count,
  COALESCE(SUM(ml.cost), 0) AS total_cost
FROM Equipment_Categories ec
LEFT JOIN Inventory i ON i.category_id = ec.category_id
LEFT JOIN Maintenance_Logs ml ON ml.inventory_id = i.inventory_id
  AND COALESCE(ml.completed_at, ml.started_at, ml.created_at) >= @start_date
  AND COALESCE(ml.completed_at, ml.started_at, ml.created_at) <  DATE_ADD(@end_date, INTERVAL 1 DAY)
GROUP BY ec.category_id, ec.name
ORDER BY total_cost DESC;
