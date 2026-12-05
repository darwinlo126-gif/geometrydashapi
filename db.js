import mysql from 'mysql2/promise';

export async function createMySqlStore(env = process.env) {
  const uri = env.MYSQL_URL || env.DATABASE_URL;
  const pool = uri
    ? mysql.createPool(uri)
    : mysql.createPool({
        host: env.MYSQL_HOST || 'localhost',
        port: Number(env.MYSQL_PORT) || 3306,
        user: env.MYSQL_USER || 'root',
        password: env.MYSQL_PASSWORD || '',
        database: env.MYSQL_DATABASE || 'geometrydash',
        waitForConnections: true,
        connectionLimit: 10,
        ...(env.MYSQL_SSL === 'true' ? { ssl: { rejectUnauthorized: false } } : {}),
      });

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id INT AUTO_INCREMENT PRIMARY KEY,
      correo VARCHAR(255) NOT NULL UNIQUE,
      clave_hash VARCHAR(255) NOT NULL,
      record INT NOT NULL DEFAULT 0,
      creado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  return {
    async findByEmail(correo) {
      const [rows] = await pool.execute(
        'SELECT correo, clave_hash AS claveHash, record FROM usuarios WHERE correo = ? LIMIT 1',
        [correo]
      );
      return rows[0] || null;
    },

    async createUser({ correo, claveHash }) {
      try {
        await pool.execute(
          'INSERT INTO usuarios (correo, clave_hash, record) VALUES (?, ?, 0)',
          [correo, claveHash]
        );
        return { correo, record: 0 };
      } catch (err) {
        if (err && (err.code === 'ER_DUP_ENTRY' || err.errno === 1062)) {
          return null;
        }
        throw err;
      }
    },

    async updateRecordIfHigher(correo, record) {
      const [res] = await pool.execute(
        'UPDATE usuarios SET record = GREATEST(record, ?) WHERE correo = ?',
        [record, correo]
      );
      if (res.affectedRows === 0) return null;
      const [rows] = await pool.execute(
        'SELECT correo, record FROM usuarios WHERE correo = ? LIMIT 1',
        [correo]
      );
      return rows[0] || null;
    },

    async getTopRanking(limit = 10) {
      const lim = Math.max(1, Math.min(50, Math.floor(Number(limit) || 10)));
      const [rows] = await pool.execute(
        `SELECT correo, record FROM usuarios ORDER BY record DESC, id ASC LIMIT ${lim}`
      );
      return rows;
    },

    async ping() {
      await pool.query('SELECT 1');
    },

    async close() {
      await pool.end();
    },
  };
}
