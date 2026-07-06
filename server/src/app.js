import express from 'express';
import apiRouter from './routes/index.js';
import notFound from './middleware/notFound.js';
import errorHandler from './middleware/errorHandler.js';

// Builds and exports the app; never calls listen() (server.js does that,
// and supertest imports this module directly in tests).
// Mount order is load-bearing — see docs/architecture/structure.md §4.
const app = express();

// F2 will insert session middleware here

app.use(express.json());

app.use('/api', apiRouter);

// F15 will insert prod static + SPA fallback here

app.use('/api', notFound);

app.use(errorHandler);

export default app;
