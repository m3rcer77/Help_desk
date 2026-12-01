import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { call, expectStatus, hasAdmin, NO_ADMIN, newTicket, privileged, student, uniq } from './helpers.mjs';

describe('10. Администратор: статистика, категории, пользователи', { skip: hasAdmin ? false : NO_ADMIN }, () => {
  let admin;
  let a;
  let b;
  before(async () => {
    admin = await privileged('admin');
    a = await student('a');
    b = await student('b');
    // Студент Б должен быть студентом на старте (на случай прерванного прогона).
    await call('PATCH', `/users/${b.user.id}/role`, { token: admin.token, body: { role: 'STUDENT' } });
    await newTicket(a.token);
  });
  after(async () => {
    if (admin && b) await call('PATCH', `/users/${b.user.id}/role`, { token: admin.token, body: { role: 'STUDENT' } });
  });

  it('администратор входит и имеет роль ADMIN', () => {
    assert.equal(admin.user.role, 'ADMIN');
  });

  it('статистика: суммы сходятся', async () => {
    const s = expectStatus(await call('GET', '/stats', { token: admin.token }), 200).data;
    const sum = (o) => Object.values(o).reduce((x, y) => x + y, 0);
    assert.deepEqual(Object.keys(s.byStatus).sort(), ['CLOSED', 'IN_PROGRESS', 'NEW', 'RESOLVED']);
    assert.deepEqual(Object.keys(s.byPriority).sort(), ['HIGH', 'LOW', 'MEDIUM']);
    assert.equal(sum(s.byStatus), s.total, 'сумма по статусам не равна общему числу');
    assert.equal(sum(s.byPriority), s.total, 'сумма по приоритетам не равна общему числу');
    assert.equal(s.byCategory.reduce((x, c) => x + c.count, 0), s.total, 'сумма по категориям не равна общему числу');
    assert.equal(s.open, s.byStatus.NEW + s.byStatus.IN_PROGRESS);
    assert.ok(s.byCategory.every((c) => typeof c.name === 'string' && c.name.length > 0), 'у категорий нет названий');
    assert.ok(s.unassigned >= 0 && s.unassigned <= s.total);
  });

  it('администратор видит заявки всех пользователей', async () => {
    const list = expectStatus(await call('GET', '/tickets', { token: admin.token }), 200).data;
    assert.ok(list.some((t) => t.creator.id === a.user.id));
  });

  it('категории: создание, дубликат, переименование, удаление', async () => {
    const name = `QA-кат-${uniq()}`;
    const created = expectStatus(await call('POST', '/categories', { token: admin.token, body: { name } }), 201).data;
    assert.equal(created.name, name);
    assert.equal(created.ticketsCount, 0);

    const visible = expectStatus(await call('GET', '/categories', { token: a.token }), 200).data;
    assert.ok(visible.some((c) => c.id === created.id), 'студент не видит новую категорию');

    expectStatus(await call('POST', '/categories', { token: admin.token, body: { name } }), 409);

    const renamed = expectStatus(await call('PATCH', `/categories/${created.id}`, { token: admin.token, body: { name: `${name}-2` } }), 200).data;
    assert.equal(renamed.name, `${name}-2`);

    expectStatus(await call('DELETE', `/categories/${created.id}`, { token: admin.token }), 204);
    const after = expectStatus(await call('GET', '/categories', { token: a.token }), 200).data;
    assert.ok(!after.some((c) => c.id === created.id), 'категория не удалилась');
  });

  it('категории: проверка входных данных → 400 / 404', async () => {
    expectStatus(await call('POST', '/categories', { token: admin.token, body: { name: 'a' } }), 400);
    expectStatus(await call('POST', '/categories', { token: admin.token, body: {} }), 400);
    expectStatus(await call('PATCH', '/categories/abc', { token: admin.token, body: { name: 'Нормальное' } }), 400);
    expectStatus(await call('PATCH', '/categories/999999', { token: admin.token, body: { name: 'Нормальное' } }), 404);
    expectStatus(await call('DELETE', '/categories/abc', { token: admin.token }), 400);
    expectStatus(await call('DELETE', '/categories/999999', { token: admin.token }), 404);
  });

  it('категорию, в которой есть заявки, удалить нельзя → 409', async () => {
    const t = await newTicket(a.token);
    expectStatus(await call('DELETE', `/categories/${t.category.id}`, { token: admin.token }), 409);
  });

  it('список пользователей: есть счётчики и нет паролей', async () => {
    const users = expectStatus(await call('GET', '/users', { token: admin.token }), 200).data;
    assert.ok(users.some((u) => u.id === admin.user.id));
    assert.ok(users.some((u) => u.id === a.user.id));
    for (const u of users) {
      assert.equal('password' in u, false, 'в списке пользователей есть пароль');
      assert.equal(typeof u.ticketsCreated, 'number');
      assert.ok(['STUDENT', 'STAFF', 'ADMIN'].includes(u.role));
    }
  });

  it('смена роли действует сразу, без повторного входа (роль берётся из базы)', async () => {
    expectStatus(await call('GET', '/users/staff', { token: b.token }), 403);
    try {
      const up = expectStatus(await call('PATCH', `/users/${b.user.id}/role`, { token: admin.token, body: { role: 'STAFF' } }), 200);
      assert.equal(up.data.role, 'STAFF');
      const r = expectStatus(await call('GET', '/users/staff', { token: b.token }), 200);
      assert.ok(r.data.some((u) => u.id === b.user.id));
      expectStatus(await call('GET', '/stats', { token: b.token }), 403);
    } finally {
      expectStatus(await call('PATCH', `/users/${b.user.id}/role`, { token: admin.token, body: { role: 'STUDENT' } }), 200);
    }
    expectStatus(await call('GET', '/users/staff', { token: b.token }), 403);
  });

  it('смена роли: нельзя себе, нельзя неизвестную роль, нельзя несуществующему пользователю', async () => {
    expectStatus(await call('PATCH', `/users/${admin.user.id}/role`, { token: admin.token, body: { role: 'STUDENT' } }), 400);
    expectStatus(await call('PATCH', `/users/${b.user.id}/role`, { token: admin.token, body: { role: 'SUPERUSER' } }), 400);
    expectStatus(await call('PATCH', '/users/999999/role', { token: admin.token, body: { role: 'STAFF' } }), 404);
    expectStatus(await call('PATCH', '/users/abc/role', { token: admin.token, body: { role: 'STAFF' } }), 400);
  });
});
