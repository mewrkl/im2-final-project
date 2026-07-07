import { Router } from 'express';
import authRoutes from './auth.js';
import enumsRoutes from './enums.js';
import customersRoutes from './customers.js';

const api = Router();

api.use('/auth', authRoutes);
api.use('/enums', enumsRoutes);
api.use('/customers', customersRoutes);

export default api;
