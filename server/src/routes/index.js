import { Router } from 'express';
import enumsRoutes from './enums.js';

const api = Router();

api.use('/enums', enumsRoutes);

export default api;
