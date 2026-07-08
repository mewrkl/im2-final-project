import * as dashboardService from '../services/dashboard.service.js';

export async function getDashboard(req, res) {
  const result = await dashboardService.getDashboard();
  res.status(200).json(result);
}

export default { getDashboard };
