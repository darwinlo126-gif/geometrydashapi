import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createApiHandler } from '../server.js';

function createMemoryStore() {
  const users = new Map();
  return {
    async ping() {},
    async findByEmail(correo) {
      return users.get(correo) || null;
    },
    async createUser({ correo, claveHash }) {
      if (users.has(correo)) return null;
      const row = { correo, claveHash, record: 0 };
      users.set(correo, row);
      return { correo, record: 0 };
    },
    async updateRecordIfHigher(correo, record) {
      const row = users.get(correo);
      if (!row) return null;
      if (record > row.record) row.record = record;
      return { correo: row.correo, record: row.record };
    },
    async getTopRanking(limit = 10) {
      return [...users.values()]
        .map((u) => ({ correo: u.correo, record: u.record }))
        .sort((a, b) => b.record - a.record)
        .slice(0, limit);
    },
  };
}

function invokeHandler(handler, method, url, bodyObj) {
  return new Promise((resolve, reject) => {
    const payload = bodyObj === undefined ? '' : JSON.stringify(bodyObj);
    const req = Readable.from(payload ? [Buffer.from(payload)] : []);
    req.method = method;
    req.url = url;

    let statusCode = 200;
    const headers = {};
    const chunks = [];
    const res = {
      writeHead(code, hdrs = {}) {
        statusCode = code;
        Object.assign(headers, hdrs);
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.from(chunk));
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: statusCode, headers, body: text ? JSON.parse(text) : null });
      },
    };

    Promise.resolve(handler(req, res)).catch(reject);
  });
}

test('flujo completo: health, registro, login, record y ranking sin exponer hashes', async () => {
  const handler = createApiHandler(createMemoryStore());

  const health = await invokeHandler(handler, 'GET', '/health');
  assert.equal(health.status, 200);
  assert.deepEqual(health.body, { ok: true, service: 'geometrydash-api', db: 'mysql' });

  const regOk = await invokeHandler(handler, 'POST', '/api/registro', {
    correo: 'Jugador@Test.com',
    clave: 'secret123',
  });
  assert.equal(regOk.status, 201);
  assert.equal(regOk.body.usuario.correo, 'jugador@test.com');

  const regDup = await invokeHandler(handler, 'POST', '/api/registro', {
    correo: 'jugador@test.com',
    clave: 'secret123',
  });
  assert.equal(regDup.status, 409);

  const loginBad = await invokeHandler(handler, 'POST', '/api/login', {
    correo: 'jugador@test.com',
    clave: 'mala',
  });
  assert.equal(loginBad.status, 401);

  const loginOk = await invokeHandler(handler, 'POST', '/api/login', {
    correo: 'jugador@test.com',
    clave: 'secret123',
  });
  assert.equal(loginOk.status, 200);

  const recUp = await invokeHandler(handler, 'POST', '/api/record', {
    correo: 'jugador@test.com',
    record: 18,
  });
  assert.equal(recUp.body.record, 18);

  const recLow = await invokeHandler(handler, 'PUT', '/api/record', {
    correo: 'jugador@test.com',
    record: 5,
  });
  assert.equal(recLow.body.record, 18);

  const rankRes = await invokeHandler(handler, 'GET', '/api/ranking');
  assert.deepEqual(rankRes.body.ranking, [{ correo: 'jugador@test.com', record: 18 }]);
  assert.equal('claveHash' in rankRes.body.ranking[0], false);
});

