import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { call, expectStatus, hasStaff, newTicket, NO_STAFF, patchTicket, privileged, student, upload, PNG } from './helpers.mjs';

describe('04. Доступ без входа и права студента', () => {
  const anonymous = [
    ['GET', '/tickets'],
    ['POST', '/tickets'],
    ['GET', '/tickets/1'],
    ['GET', '/categories'],
    ['GET', '/stats'],
    ['GET', '/users'],
    ['GET', '/users/staff'],
    ['GET', '/attachments/1/download'],
  ];
  for (const [method, url] of anonymous) {
    it(`${method} ${url} без токена → 401`, async () => {
      expectStatus(await call(method, url, { body: {} }), 401);
    });
  }

  it('студенту закрыты административные маршруты → 403', async () => {
    const a = await student('a');
    for (const [method, url] of [
      ['GET', '/stats'],
      ['GET', '/users'],
      ['GET', '/users/staff'],
      ['POST', '/categories'],
      ['PATCH', '/categories/1'],
      ['DELETE', '/categories/1'],
      ['PATCH', `/users/${a.user.id}/role`],
    ]) {
      expectStatus(await call(method, url, { token: a.token, body: { name: 'Хак', role: 'ADMIN' } }), 403);
    }
  });

  it('студент не может сделать себя администратором через /users/:id/role → 403', async () => {
    const a = await student('a');
    expectStatus(await call('PATCH', `/users/${a.user.id}/role`, { token: a.token, body: { role: 'ADMIN' } }), 403);
    const me = expectStatus(await call('GET', '/users/me', { token: a.token }), 200);
    assert.equal(me.data.role, 'STUDENT');
  });
});

describe('05. Изоляция студентов: чужая заявка для студента не существует', () => {
  let a;
  let b;
  let ticket;
  before(async () => {
    a = await student('a');
    b = await student('b');
    ticket = await newTicket(a.token);
  });

  it('студент Б не может открыть заявку студента А → 404', async () => {
    expectStatus(await call('GET', `/tickets/${ticket.id}`, { token: b.token }), 404);
  });

  it('заявка студента А не попадает в список студента Б', async () => {
    const list = expectStatus(await call('GET', '/tickets', { token: b.token }), 200).data;
    assert.ok(!list.some((t) => t.id === ticket.id));
    assert.ok(list.every((t) => t.creator.id === b.user.id));
  });

  it('студент Б не может комментировать чужую заявку → 404', async () => {
    expectStatus(await call('POST', `/tickets/${ticket.id}/comments`, { token: b.token, body: { text: 'вторжение' } }), 404);
  });

  it('студент Б не может менять статус чужой заявки → 404', async () => {
    expectStatus(await patchTicket(b.token, ticket.id, { status: 'IN_PROGRESS' }), 404);
  });

  it('студент Б не может загружать файлы в чужую заявку → 404', async () => {
    expectStatus(await upload(b.token, ticket.id, PNG, 'image/png', 'x.png'), 404);
  });

  it('фильтры не позволяют студенту увидеть чужое (mine, assignedToId, createdBy)', async () => {
    for (const q of ['?assignedToId=none', '?assignedToId=me', '?mine=false', `?creatorId=${a.user.id}`]) {
      const list = expectStatus(await call('GET', `/tickets${q}`, { token: b.token }), 200).data;
      assert.ok(list.every((t) => t.creator.id === b.user.id), `утечка чужих заявок при ${q}`);
    }
  });

  it('студент не может взять свою заявку в работу и назначить исполнителя → 403', async () => {
    expectStatus(await patchTicket(a.token, ticket.id, { status: 'IN_PROGRESS' }), 403);
    expectStatus(await patchTicket(a.token, ticket.id, { assignedToId: a.user.id }), 403);
  });

  it('студент не может сразу закрыть новую заявку → 403', async () => {
    expectStatus(await patchTicket(a.token, ticket.id, { status: 'CLOSED' }), 403);
  });
});

describe('06. Права сотрудника', { skip: hasStaff ? false : NO_STAFF }, () => {
  let a;
  let staff;
  let ticket;
  before(async () => {
    a = await student('a');
    staff = await privileged('staff');
    ticket = await newTicket(a.token);
  });

  it('сотрудник входит и имеет роль STAFF', () => {
    assert.equal(staff.user.role, 'STAFF');
  });

  it('сотрудник видит заявки всех студентов', async () => {
    const list = expectStatus(await call('GET', '/tickets', { token: staff.token }), 200).data;
    assert.ok(list.some((t) => t.id === ticket.id));
  });

  it('сотрудник открывает чужую заявку и видит доступные действия', async () => {
    const t = expectStatus(await call('GET', `/tickets/${ticket.id}`, { token: staff.token }), 200).data;
    assert.deepEqual(t.allowedTransitions, ['IN_PROGRESS']);
    assert.equal(t.canAssign, true);
  });

  it('сотрудник получает список исполнителей', async () => {
    const r = expectStatus(await call('GET', '/users/staff', { token: staff.token }), 200);
    assert.ok(r.data.some((u) => u.id === staff.user.id));
    assert.ok(r.data.every((u) => u.role === 'STAFF' || u.role === 'ADMIN'));
  });

  it('сотрудник не имеет доступа к администрированию → 403', async () => {
    for (const [method, url] of [
      ['GET', '/stats'],
      ['GET', '/users'],
      ['POST', '/categories'],
      ['DELETE', '/categories/1'],
      ['PATCH', `/users/${a.user.id}/role`],
    ]) {
      expectStatus(await call(method, url, { token: staff.token, body: { name: 'Хак', role: 'ADMIN' } }), 403);
    }
  });

  it('сотрудник может комментировать чужую заявку', async () => {
    expectStatus(await call('POST', `/tickets/${ticket.id}/comments`, { token: staff.token, body: { text: 'Принято, разбираемся' } }), 201);
  });

  it('фильтры исполнителя: me / none', async () => {
    const mine = expectStatus(await call('GET', '/tickets?assignedToId=me', { token: staff.token }), 200).data;
    assert.ok(mine.every((t) => t.assignedTo?.id === staff.user.id));
    const none = expectStatus(await call('GET', '/tickets?assignedToId=none', { token: staff.token }), 200).data;
    assert.ok(none.every((t) => t.assignedTo === null));
    assert.ok(none.some((t) => t.id === ticket.id));
  });
});
