import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { call, env, expectStatus, firstCategoryId, hasKey, ORIGIN, qs, student, uniq } from './helpers.mjs';

describe('11. Безопасность: заголовки, CORS, подозрительные данные', () => {
  let a;
  let categoryId;
  before(async () => {
    a = await student('a');
    categoryId = await firstCategoryId(a.token);
  });

  it('ответы содержат защитные заголовки и не раскрывают Express', async () => {
    const r = await call('GET', '/health');
    assert.ok((r.headers.get('x-content-type-options') || '').includes('nosniff'));
    assert.ok((r.headers.get('x-frame-options') || '').toUpperCase().includes('DENY'));
    assert.equal(r.headers.get('x-powered-by'), null, 'заголовок X-Powered-By раскрывает технологию');
  });

  it('CORS закрыт для чужих сайтов', { skip: env('CORS_ORIGIN') ? 'CORS_ORIGIN задан намеренно' : false }, async () => {
    const r = await call('GET', '/health', { headers: { Origin: 'https://evil.example' } });
    assert.equal(r.headers.get('access-control-allow-origin'), null);
  });

  it('документация Swagger открывается', async () => {
    const r = await call('GET', `${ORIGIN}/api-docs/`, { absolute: true });
    assert.equal(r.status, 200);
    assert.ok(r.type.includes('html'));
  });

  it('пароли не попадают ни в какие ответы', async () => {
    const me = expectStatus(await call('GET', '/users/me', { token: a.token }), 200);
    assert.equal(hasKey(me.data, 'password'), false);
    const t = expectStatus(await call('GET', '/tickets', { token: a.token }), 200);
    assert.equal(hasKey(t.data, 'password'), false);
  });

  it('SQL-подобный текст сохраняется как обычный текст и ничего не ломает', async () => {
    const title = `'; DROP TABLE "Ticket"; -- ${uniq()}`;
    const r = expectStatus(
      await call('POST', '/tickets', { token: a.token, body: { title, description: "1' OR '1'='1", categoryId } }),
      201,
    );
    assert.equal(r.data.title, title);
    expectStatus(await call('GET', '/tickets', { token: a.token }), 200);
  });

  it('HTML/скрипт в заявке возвращается как данные, без изменений и в формате JSON', async () => {
    const title = `<script>alert("xss")</script> ${uniq()}`;
    const r = expectStatus(await call('POST', '/tickets', { token: a.token, body: { title, description: '<img src=x onerror=alert(1)>', categoryId } }), 201);
    assert.equal(r.data.title, title);
    assert.ok(r.type.includes('application/json'));
  });

  it('спецсимволы в поиске не ломают запрос', async () => {
    for (const q of ["%", "_", "\\", "'", '"; --', '%27%20OR%201=1']) {
      expectStatus(await call('GET', `/tickets${qs({ q })}`, { token: a.token }), 200);
    }
  });

  it('сервер продолжает работать', async () => {
    expectStatus(await call('GET', '/health'), 200);
  });
});

// ОПАСНЫЙ тест: на 15 минут блокирует вход с вашего адреса (сбрасывается командой docker compose restart backend).
// Включается только явно:  RUN_RATE_LIMIT_TEST=1 npm test
describe('12. Ограничение частоты входа (необязательный)', { skip: env('RUN_RATE_LIMIT_TEST') ? false : 'выключен (RUN_RATE_LIMIT_TEST=1 включает)' }, () => {
  it('после множества неудачных попыток вход блокируется ответом 429', async () => {
    const statuses = [];
    for (let i = 0; i < 40; i += 1) {
      const r = await call('POST', '/auth/login', { body: { email: 'ratelimit@test.ru', password: 'wrong-password' }, allow429: true });
      statuses.push(r.status);
    }
    assert.ok(statuses.includes(429), `429 не получен, статусы: ${[...new Set(statuses)]}`);
  });
});
