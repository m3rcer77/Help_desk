import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { call, expectStatus, firstCategoryId, student } from './helpers.mjs';

describe('03. Проверка входных данных: сервер отвечает ошибкой, а не падает', () => {
  let a;
  let categoryId;
  before(async () => {
    a = await student('a');
    categoryId = await firstCategoryId(a.token);
  });

  const valid = () => ({ title: 'Нормальный заголовок', description: 'Нормальное описание', priority: 'LOW', room: '1', categoryId });
  const create = (patch) => call('POST', '/tickets', { token: a.token, body: { ...valid(), ...patch } });

  const badBodies = [
    ['пустой заголовок', { title: ' ' }],
    ['заголовок короче 3 символов', { title: 'ab' }],
    ['заголовок длиннее 120 символов', { title: 'я'.repeat(121) }],
    ['заголовок — число, а не строка', { title: 123 }],
    ['описание короче 5 символов', { description: 'abcd' }],
    ['описание длиннее 5000 символов', { description: 'я'.repeat(5001) }],
    ['недопустимый приоритет', { priority: 'URGENT' }],
    ['приоритет null', { priority: null }],
    ['аудитория длиннее 50 символов', { room: 'я'.repeat(51) }],
    ['нет categoryId', { categoryId: undefined }],
    ['categoryId — строка', { categoryId: 'abc' }],
    ['categoryId — дробное число', { categoryId: 1.5 }],
    ['categoryId = 0', { categoryId: 0 }],
    ['несуществующая категория', { categoryId: 999999 }],
  ];
  for (const [name, patch] of badBodies) {
    it(`создание заявки: ${name} → 400`, async () => {
      expectStatus(await create(patch), 400);
    });
  }

  it('некорректный JSON → 400', async () => {
    expectStatus(await call('POST', '/tickets', { token: a.token, raw: '{broken json' }), 400);
  });

  it('слишком большое тело запроса → 413', async () => {
    expectStatus(await create({ description: 'я'.repeat(150_000) }), 413);
  });

  for (const id of ['abc', '0', '-1', '1.5', '99999999999']) {
    it(`GET /tickets/${id} → 400`, async () => {
      expectStatus(await call('GET', `/tickets/${id}`, { token: a.token }), 400);
    });
  }

  it('GET /tickets/99999999 (нет такой заявки) → 404', async () => {
    expectStatus(await call('GET', '/tickets/99999999', { token: a.token }), 404);
  });

  it('комментарий к несуществующей заявке → 404', async () => {
    expectStatus(await call('POST', '/tickets/99999999/comments', { token: a.token, body: { text: 'привет' } }), 404);
  });

  it('несуществующий маршрут → 404 в формате JSON', async () => {
    const r = expectStatus(await call('GET', '/no-such-route'), 404);
    assert.ok(r.data?.error);
  });

  it('сервер продолжает работать после всех некорректных запросов', async () => {
    expectStatus(await call('GET', '/health'), 200);
  });
});
