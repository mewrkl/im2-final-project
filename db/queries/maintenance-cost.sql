-- =====================================================================
--  Report 4: Maintenance Cost Report  (PRD §5.12 #4)
--  Cumulative maintenance SPEND per unit and per category, within a
--  date range, bucketed by when each job finished (completed_at).
--
--  Completed logs only, summing actual_cost. An open job carries an
--  estimated_cost -- a forecast of what the repair should run -- which is
--  deliberately excluded: this report answers "what has the shop spent",
--  and a quote is not money out the door. The status filter therefore
--  also makes completed_at safe to read directly, since a Completed row
--  always has one.
--
--  Both filters sit in the LEFT JOIN's ON clause, never a WHERE: moving
--  them would drop the zero-activity units and categories the flat LEFT
--  JOIN exists to preserve.
--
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
  COALESCE(SUM(ml.actual_cost), 0)  AS total_cost
FROM Inventory i
JOIN Equipment_Categories ec ON ec.category_id = i.category_id
LEFT JOIN Maintenance_Logs ml ON ml.inventory_id = i.inventory_id
  AND ml.status = 'Completed'
  AND ml.completed_at >= @start_date
  AND ml.completed_at <  DATE_ADD(@end_date, INTERVAL 1 DAY)
GROUP BY i.inventory_id, i.serial_number, i.model, ec.name
ORDER BY total_cost DESC, i.inventory_id;

-- (2) Per category rollup
SELECT
  ec.category_id,
  ec.name AS category,
  COUNT(ml.maintenance_id)         AS log_count,
  COALESCE(SUM(ml.actual_cost), 0) AS total_cost
FROM Equipment_Categories ec
LEFT JOIN Inventory i ON i.category_id = ec.category_id
LEFT JOIN Maintenance_Logs ml ON ml.inventory_id = i.inventory_id
  AND ml.status = 'Completed'
  AND ml.completed_at >= @start_date
  AND ml.completed_at <  DATE_ADD(@end_date, INTERVAL 1 DAY)
GROUP BY ec.category_id, ec.name
ORDER BY total_cost DESC;
