import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { call, expectStatus, getTicket, hasAdmin, hasStaff, newTicket, NO_ADMIN, NO_STAFF, patchTicket, privileged, sorted, student, upload, PNG } from './helpers.mjs';

describe('07. Жизненный цикл заявки', { skip: hasStaff ? false : NO_STAFF }, () => {
  let a;
  let staff;
  let t;
  before(async () => {
    a = await student('a');
    staff = await privileged('staff');
    t = await newTicket(a.token, { title: 'QA жизненный цикл', priority: 'HIGH' });
  });

  it('нельзя перескочить статус: NEW → RESOLVED и NEW → CLOSED → 403', async () => {
    expectStatus(await patchTicket(staff.token, t.id, { status: 'RESOLVED' }), 403);
    expectStatus(await patchTicket(staff.token, t.id, { status: 'CLOSED' }), 403);
    expectStatus(await patchTicket(staff.token, t.id, { status: 'NEW' }), 403);
  });

  it('пустой запрос и неизвестный статус → 400', async () => {
    expectStatus(await patchTicket(staff.token, t.id, {}), 400);
    expectStatus(await patchTicket(staff.token, t.id, { status: 'FOO' }), 400);
  });

  it('несуществующая заявка → 404', async () => {
    expectStatus(await patchTicket(staff.token, 99999999, { status: 'IN_PROGRESS' }), 404);
  });

  it('сотрудник берёт в работу: статус IN_PROGRESS, он становится исполнителем, история записана', async () => {
    const r = expectStatus(await patchTicket(staff.token, t.id, { status: 'IN_PROGRESS' }), 200).data;
    assert.equal(r.status, 'IN_PROGRESS');
    assert.equal(r.assignedTo?.id, staff.user.id);
    const actions = r.history.map((h) => h.action);
    assert.ok(actions.some((x) => x.includes('Новая') && x.includes('В работе')), `нет записи о смене статуса: ${actions}`);
    assert.ok(actions.some((x) => x.startsWith('Назначен исполнитель')), `нет записи о назначении: ${actions}`);
  });

  it('снятие и повторное назначение исполнителя', async () => {
    const off = expectStatus(await patchTicket(staff.token, t.id, { assignedToId: null }), 200).data;
    assert.equal(off.assignedTo, null);
    assert.ok(off.history.some((h) => h.action === 'Исполнитель снят'));
    const on = expectStatus(await patchTicket(staff.token, t.id, { assignedToId: staff.user.id }), 200).data;
    assert.equal(on.assignedTo.id, staff.user.id);
  });

  it('исполнителем нельзя назначить студента, несуществующего или некорректный id → 400', async () => {
    expectStatus(await patchTicket(staff.token, t.id, { assignedToId: a.user.id }), 400);
    expectStatus(await patchTicket(staff.token, t.id, { assignedToId: 999999 }), 400);
    expectStatus(await patchTicket(staff.token, t.id, { assignedToId: 'abc' }), 400);
  });

  it('студент не может закрыть заявку, пока она не решена → 403', async () => {
    expectStatus(await patchTicket(a.token, t.id, { status: 'CLOSED' }), 403);
    expectStatus(await patchTicket(a.token, t.id, { status: 'RESOLVED' }), 403);
  });

  it('сотрудник отмечает заявку решённой; студент получает действия «закрыть» и «вернуть»', async () => {
    const r = expectStatus(await patchTicket(staff.token, t.id, { status: 'RESOLVED' }), 200).data;
    assert.equal(r.status, 'RESOLVED');
    const forStudent = await getTicket(a.token, t.id);
    assert.deepEqual(sorted(forStudent.allowedTransitions), ['CLOSED', 'IN_PROGRESS']);
    const forStaff = await getTicket(staff.token, t.id);
    assert.deepEqual(forStaff.allowedTransitions, ['IN_PROGRESS']);
  });

  it('студент возвращает заявку в работу: исполнитель остаётся прежним', async () => {
    const r = expectStatus(await patchTicket(a.token, t.id, { status: 'IN_PROGRESS' }), 200).data;
    assert.equal(r.status, 'IN_PROGRESS');
    assert.equal(r.assignedTo?.id, staff.user.id);
    expectStatus(await patchTicket(staff.token, t.id, { status: 'RESOLVED' }), 200);
  });

  it('студент подтверждает решение: заявка закрыта', async () => {
    const r = expectStatus(await patchTicket(a.token, t.id, { status: 'CLOSED' }), 200).data;
    assert.equal(r.status, 'CLOSED');
    assert.deepEqual(r.allowedTransitions, []);
    assert.equal(r.canComment, false);
    assert.equal(r.canAssign, false);
    assert.equal(r.canAttach, false);
  });

  it('закрытая заявка не меняется: статус, исполнитель, комментарии, файлы → 400', async () => {
    expectStatus(await patchTicket(staff.token, t.id, { status: 'IN_PROGRESS' }), 400);
    expectStatus(await patchTicket(staff.token, t.id, { assignedToId: null }), 400);
    expectStatus(await call('POST', `/tickets/${t.id}/comments`, { token: a.token, body: { text: 'ещё' } }), 400);
    expectStatus(await upload(a.token, t.id, PNG, 'image/png', 'late.png'), 400);
  });

  it('история полная: у каждой записи есть автор, порядок хронологический', async () => {
    const full = await getTicket(a.token, t.id);
    assert.ok(full.history.length >= 8, `в истории только ${full.history.length} записей`);
    assert.ok(full.history.every((h) => h.user?.fullName), 'у записи истории нет автора');
    const times = full.history.map((h) => new Date(h.createdAt).getTime());
    assert.deepEqual(times, [...times].sort((x, y) => x - y));
  });
});

describe('08. Закрытие заявки сотрудником и администратором', { skip: hasStaff && hasAdmin ? false : hasStaff ? NO_ADMIN : NO_STAFF }, () => {
  it('сотрудник не может закрыть решённую заявку (403), администратор может (200)', async () => {
    const a = await student('a');
    const staff = await privileged('staff');
    const admin = await privileged('admin');
    const t = await newTicket(a.token);
    expectStatus(await patchTicket(staff.token, t.id, { status: 'IN_PROGRESS' }), 200);
    expectStatus(await patchTicket(staff.token, t.id, { status: 'RESOLVED' }), 200);
    expectStatus(await patchTicket(staff.token, t.id, { status: 'CLOSED' }), 403);
    const adminView = await getTicket(admin.token, t.id);
    assert.deepEqual(sorted(adminView.allowedTransitions), ['CLOSED', 'IN_PROGRESS']);
    const closed = expectStatus(await patchTicket(admin.token, t.id, { status: 'CLOSED' }), 200).data;
    assert.equal(closed.status, 'CLOSED');
  });

  it('администратор назначает исполнителем сотрудника', async () => {
    const a = await student('a');
    const staff = await privileged('staff');
    const admin = await privileged('admin');
    const t = await newTicket(a.token);
    const r = expectStatus(await patchTicket(admin.token, t.id, { assignedToId: staff.user.id }), 200).data;
    assert.equal(r.assignedTo.id, staff.user.id);
  });
});
