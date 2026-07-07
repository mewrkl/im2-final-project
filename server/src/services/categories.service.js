import pool from '../db/pool.js';
import * as categoriesDb from '../db/categories.js';
import { AppError } from '../shared/AppError.js';

// Single-statement writes only — no transactions needed here (ADR-0005).

export async function list() {
  return categoriesDb.list(pool);
}

export async function getById(id) {
  const row = await categoriesDb.getById(pool, id);
  if (!row) {
    throw new AppError(404, 'Category not found');
  }
  return row;
}

/**
 * data: { name, description, default_daily_rate }
 * `default_daily_rate` is a form-prefill convenience only — changing it
 * never touches existing units' `daily_rate` (per-unit rate is
 * authoritative and gets snapshot into rental lines at checkout, D8).
 */
export async function create(data) {
  const existing = await categoriesDb.findByName(pool, data.name);
  if (existing) {
    throw new AppError(409, 'A category with this name already exists');
  }

  try {
    const insertId = await categoriesDb.create(pool, data);
    return categoriesDb.getById(pool, insertId);
  } catch (err) {
    // Race-safe backstop behind the pre-check above (uq_category_name).
    if (err && err.code === 'ER_DUP_ENTRY') {
      throw new AppError(409, 'A category with this name already exists');
    }
    throw err;
  }
}

export async function update(id, data) {
  await getById(id); // 404s if missing

  const existing = await categoriesDb.findByName(pool, data.name);
  if (existing && existing.category_id !== id) {
    throw new AppError(409, 'A category with this name already exists');
  }

  try {
    await categoriesDb.update(pool, id, data);
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      throw new AppError(409, 'A category with this name already exists');
    }
    throw err;
  }

  return categoriesDb.getById(pool, id);
}

export async function remove(id) {
  await getById(id); // 404s if missing

  const unitCount = await categoriesDb.countUnits(pool, id);
  if (unitCount > 0) {
    throw new AppError(409, `Category has ${unitCount} equipment unit(s) and cannot be deleted`);
  }

  try {
    await categoriesDb.remove(pool, id);
  } catch (err) {
    // Race-safe backstop behind the pre-check above (fk_inventory_category, RESTRICT).
    if (err && err.code === 'ER_ROW_IS_REFERENCED_2') {
      throw new AppError(409, 'Category has equipment unit(s) and cannot be deleted');
    }
    throw err;
  }
}

export default { list, getById, create, update, remove };
