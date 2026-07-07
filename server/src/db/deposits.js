// Executor-first (ADR-0005): pool for reads (none yet — F10 adds them),
// connection for anything inside a transaction. Today the only writer is the
// checkout transaction (rentals.service.checkout); F10 will extend this file
// with the resolve-deposit read/update path.

/**
 * Checkout step 7 (structure.md §2 / D7): inserts the 1:1 Deposits row,
 * status defaulting to 'Held'. Two shapes, both parameterized:
 *  - override present (tested by `!== null`, never truthiness — an override
 *    of exactly 0 must win, not fall through to the computed sum): a plain
 *    INSERT with the given amount.
 *  - no override: amount = SUM of the (already row-locked) units'
 *    deposit_amount, computed in SQL — the rows are still X-locked from
 *    lockByIds, so the sum is exactly the values just checked.
 * Returns insertId.
 */
export async function create(executor, { rentalId, method, depositOverride, inventoryIds }) {
  if (depositOverride !== null && depositOverride !== undefined) {
    const [result] = await executor.query(
      `INSERT INTO Deposits (rental_id, amount, method) VALUES (?, ?, ?)`,
      [rentalId, depositOverride, method]
    );
    return result.insertId;
  }

  const placeholders = inventoryIds.map(() => '?').join(', ');
  const [result] = await executor.query(
    `INSERT INTO Deposits (rental_id, amount, method)
     SELECT ?, COALESCE(SUM(deposit_amount), 0), ?
       FROM Inventory
      WHERE inventory_id IN (${placeholders})`,
    [rentalId, method, ...inventoryIds]
  );
  return result.insertId;
}

export default { create };
