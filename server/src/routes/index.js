import { Router } from 'express';
import authRoutes from './auth.js';
import enumsRoutes from './enums.js';
import customersRoutes from './customers.js';
import categoriesRoutes from './categories.js';
import damageRoutes from './damage.js';
import dashboardRoutes from './dashboard.js';
import depositsRoutes from './deposits.js';
import inventoryRoutes from './inventory.js';
import maintenanceRoutes from './maintenance.js';
import penaltiesRoutes from './penalties.js';
import reportsRoutes from './reports.js';
import rentalsRoutes from './rentals.js';
import staffRoutes from './staff.js';
import settingsRoutes from './settings.js';

const api = Router();

api.use('/auth', authRoutes);
api.use('/enums', enumsRoutes);
api.use('/customers', customersRoutes);
api.use('/categories', categoriesRoutes);
api.use('/damage', damageRoutes);
api.use('/dashboard', dashboardRoutes);
api.use('/deposits', depositsRoutes);
api.use('/inventory', inventoryRoutes);
api.use('/maintenance', maintenanceRoutes);
api.use('/penalties', penaltiesRoutes);
api.use('/reports', reportsRoutes);
api.use('/rentals', rentalsRoutes);
api.use('/staff', staffRoutes);
api.use('/settings', settingsRoutes);

export default api;
