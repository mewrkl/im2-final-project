import 'dotenv/config';
import pool from './db/pool.js';
import config from './config.js';
import app from './app.js';
import sessionStore from './shared/sessionStore.js';

async function main() {
  try {
    await pool.query('SELECT 1');
  } catch (err) {
    console.error('Failed to connect to the database. Check DB_HOST/DB_PORT/DB_NAME in .env and that MySQL is running.');
    process.exit(1);
    return;
  }

  const server = app.listen(config.port, () => {
    console.log(`Server listening on port ${config.port}`);
  });

  const shutdown = async () => {
    await sessionStore.close();
    await pool.end();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return server;
}

main();
