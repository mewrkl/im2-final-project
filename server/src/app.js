import express from 'express';
import session from 'express-session';
import apiRouter from './routes/index.js';
import notFound from './middleware/notFound.js';
import errorHandler from './middleware/errorHandler.js';
import config from './config.js';
import sessionStore from './shared/sessionStore.js';

// Builds and exports the app; never calls listen() (server.js does that,
// and supertest imports this module directly in tests).
// Mount order is load-bearing — see docs/architecture/structure.md §4.
const app = express();

app.use(session({
  store: sessionStore,
  secret: config.session.secret,
  resave: false,
  saveUninitialized: false,   // no session row until login writes to the session
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,    // secure cookie over dev http silently breaks login (ADR-0002)
    maxAge: 12 * 60 * 60 * 1000,  // one full shop day — see Decisions
  },
}));

app.use(express.json());

app.use('/api', apiRouter);

// production static serving + SPA fallback slots in here

app.use('/api', notFound);

app.use(errorHandler);

export default app;
