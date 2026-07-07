import { Router } from 'express';
import authRoutes from './auth.js';
import enumsRoutes from './enums.js';
import customersRoutes from './customers.js';
import categoriesRoutes from './categories.js';
import inventoryRoutes from './inventory.js';

const api = Router();

api.use('/auth', authRoutes);
api.use('/enums', enumsRoutes);
api.use('/customers', customersRoutes);
api.use('/categories', categoriesRoutes);
api.use('/inventory', inventoryRoutes);

export default api;
