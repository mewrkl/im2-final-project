import mysql from 'mysql2/promise';
import config from '../config.js';

// dateStrings: true — dates flow as strings end-to-end; day math happens in SQL
// (DATEDIFF/CURDATE), never in JS (ADR-0006).
// multipleStatements: false — batched SQL is never sent as one string (ADR-0010).
// namedPlaceholders intentionally NOT enabled — only positional `?` params.
const pool = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  charset: 'utf8mb4',
  dateStrings: true,
  multipleStatements: false,
  connectionLimit: 10,
});

export default pool;
