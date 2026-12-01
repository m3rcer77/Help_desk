import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { API, call, expectStatus, firstCategoryId, student } from './helpers.mjs';

describe('00. Предусловия', () => {
  it(`сервер доступен (${API}) и база данных отвечает`, async () => {
    const r = expectStatus(await call('GET', '/health'), 200);
    assert.equal(r.data.status, 'OK');
  });

  it('seed выполнен: в базе есть категории', async () => {
    const a = await student('a');
    assert.ok((await firstCategoryId(a.token)) > 0);
  });
});
