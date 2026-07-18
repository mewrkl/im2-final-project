import * as reportsService from '../services/reports.service.js';

export async function rentalHistory(req, res) {
  const rows = await reportsService.rentalHistory(req.query);
  res.status(200).json(rows);
}

export async function equipmentUtilization(req, res) {
  const result = await reportsService.equipmentUtilization(req.query);
  res.status(200).json(result);
}

export async function depositSummary(req, res) {
  const rows = await reportsService.depositSummary(req.query);
  res.status(200).json(rows);
}

export async function maintenanceCost(req, res) {
  const result = await reportsService.maintenanceCost(req.query);
  res.status(200).json(result);
}

export async function penaltyCollection(req, res) {
  const result = await reportsService.penaltyCollection(req.query);
  res.status(200).json(result);
}

export async function revenueByDay(req, res) {
  const rows = await reportsService.revenueByDay(req.query);
  res.status(200).json(rows);
}

export default { rentalHistory, equipmentUtilization, depositSummary, maintenanceCost, penaltyCollection, revenueByDay };
