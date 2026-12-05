import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createMySqlStore } from './db.js';

const MAX_BODY_BYTES = 16 * 1024;

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hashHex] = String(stored || '').split(':');
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Cuerpo demasiado grande'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(Object.assign(new Error('JSON inválido'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

export function createApiHandler(store) {
  return async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const method = (req.method || 'GET').toUpperCase();

    if (method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    try {
      if (method === 'GET' && url.pathname === '/health') {
        if (store.ping) await store.ping();
        sendJson(res, 200, { ok: true, service: 'geometrydash-api', db: 'mysql' });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/registro') {
        const body = await readJsonBody(req);
        const correo = normalizeEmail(body.correo);
        const clave = String(body.clave || '');

        if (!correo || !correo.includes('@') || clave.length < 4) {
          sendJson(res, 400, { ok: false, error: 'Correo inválido o contraseña menor a 4 caracteres' });
          return;
        }

        const creado = await store.createUser({
          correo,
          claveHash: hashPassword(clave),
        });
        if (!creado) {
          sendJson(res, 409, { ok: false, error: 'Este correo ya está registrado' });
          return;
        }

        sendJson(res, 201, { ok: true, usuario: creado });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/login') {
        const body = await readJsonBody(req);
        const correo = normalizeEmail(body.correo);
        const clave = String(body.clave || '');

        if (!correo || !clave) {
          sendJson(res, 400, { ok: false, error: 'Por favor llena todos los campos' });
          return;
        }

        const user = await store.findByEmail(correo);
        if (!user || !verifyPassword(clave, user.claveHash)) {
          sendJson(res, 401, { ok: false, error: 'Usuario o contraseña incorrectos' });
          return;
        }

        sendJson(res, 200, { ok: true, usuario: { correo: user.correo, record: user.record || 0 } });
        return;
      }

      if ((method === 'POST' || method === 'PUT') && url.pathname === '/api/record') {
        const body = await readJsonBody(req);
        const correo = normalizeEmail(body.correo);
        const record = Number(body.record);

        if (!correo || !Number.isFinite(record) || record < 0) {
          sendJson(res, 400, { ok: false, error: 'Datos de récord inválidos' });
          return;
        }

        const updated = await store.updateRecordIfHigher(correo, Math.floor(record));
        if (!updated) {
          sendJson(res, 404, { ok: false, error: 'Usuario no encontrado' });
          return;
        }

        sendJson(res, 200, { ok: true, correo: updated.correo, record: updated.record || 0 });
        return;
      }

      if (method === 'GET' && url.pathname === '/api/ranking') {
        const ranking = await store.getTopRanking(10);
        sendJson(res, 200, { ok: true, ranking });
        return;
      }

      sendJson(res, 404, { ok: false, error: 'Ruta no encontrada' });
    } catch (err) {
      sendJson(res, err.statusCode || 500, { ok: false, error: err.message || 'Error interno' });
    }
  };
}

export function createApiServer(store) {
  return http.createServer(createApiHandler(store));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const envPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '.env');
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envPath);
  }
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  const store = await createMySqlStore(process.env);
  const server = createApiServer(store);
  server.listen(port, host, () => {
    console.log(`GeometryDash API (MySQL) escuchando en http://${host}:${port}`);
  });
}
