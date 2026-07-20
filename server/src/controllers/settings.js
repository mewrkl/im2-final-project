import * as settingsService from '../services/settings.service.js';
import { money, percent, string } from '../shared/validate.js';
import { AppError } from '../shared/AppError.js';

/** Trims a string; missing/empty is allowed and becomes ''. */
function trimmedOrEmpty(value, field, maxLength) {
  if (value === undefined || value === null || value === '') {
    return '';
  }
  if (typeof value !== 'string') {
    throw new AppError(400, `${field} must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new AppError(400, `${field} must be at most ${maxLength} characters`);
  }
  return trimmed;
}

function requiredString(value, field, maxLength) {
  const v = string(value, field).trim();
  if (v.length > maxLength) {
    throw new AppError(400, `${field} must be at most ${maxLength} characters`);
  }
  return v;
}

export async function get(req, res) {
  const row = await settingsService.get();
  res.status(200).json(row);
}

export async function update(req, res) {
  const daily_penalty_rate = money(req.body.daily_penalty_rate, 'daily_penalty_rate');
  const deposit_percentage = percent(req.body.deposit_percentage, 'deposit_percentage');
  const shop_name = requiredString(req.body.shop_name, 'shop_name', 150);
  const shop_address = trimmedOrEmpty(req.body.shop_address, 'shop_address', 255);
  const shop_phone = trimmedOrEmpty(req.body.shop_phone, 'shop_phone', 50);

  const row = await settingsService.update({
    daily_penalty_rate,
    deposit_percentage,
    shop_name,
    shop_address,
    shop_phone,
  });
  res.status(200).json(row);
}

export default { get, update };
