import session from 'express-session';
import expressMysqlSession from 'express-mysql-session';
import config from '../config.js';

// express-mysql-session (ADR-0003): built from its OWN callback-style
// connection options — NEVER the mysql2/promise pool. createDatabaseTable is
// false because the `sessions` table is owned by db/schema.sql; no
// tableName/columnNames overrides — schema.sql copies the library defaults
// exactly (sessions / session_id / expires / data).
const MySQLStore = expressMysqlSession(session);

const sessionStore = new MySQLStore({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  createDatabaseTable: false,
});

export default sessionStore;
