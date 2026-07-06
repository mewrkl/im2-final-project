import { Router } from 'express';
import authRoutes from './auth.js';
import enumsRoutes from './enums.js';

const api = Router();

api.use('/auth', authRoutes);
api.use('/enums', enumsRoutes);

export default api;
