// Single reader of process.env in the whole server (structure.md §5).
// Every other module imports `config` instead of touching process.env directly.

const isProd = process.env.NODE_ENV === 'production';

const config = Object.freeze({
  isProd,
  port: Number(process.env.PORT) || 3000,
  db: Object.freeze({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'photo_rental',
  }),
  session: Object.freeze({
    secret: process.env.SESSION_SECRET || 'change-me-in-dev',
  }),
});

export default config;
