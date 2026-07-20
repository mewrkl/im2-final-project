import * as reportsService from '../services/reports.service.js';

export async function rentalHistory(req, res) {
  const rows = await reportsService.rentalHistory(req.query);
  res.status(200).json(rows);
}

export async function equipmentPerformance(req, res) {
  const result = await reportsService.equipmentPerformance(req.query);
  res.status(200).json(result);
}

export async function recovery(req, res) {
  const result = await reportsService.recovery(req.query);
  res.status(200).json(result);
}

export async function revenueByPeriod(req, res) {
  const rows = await reportsService.revenueByPeriod(req.query);
  res.status(200).json(rows);
}

export default { rentalHistory, equipmentPerformance, recovery, revenueByPeriod };
