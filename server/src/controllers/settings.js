import * as settingsService from '../services/settings.service.js';
import { money } from '../shared/validate.js';

export async function get(req, res) {
  const row = await settingsService.get();
  res.status(200).json(row);
}

export async function update(req, res) {
  const daily_penalty_rate = money(req.body.daily_penalty_rate, 'daily_penalty_rate');
  const row = await settingsService.update(daily_penalty_rate);
  res.status(200).json(row);
}

export default { get, update };
