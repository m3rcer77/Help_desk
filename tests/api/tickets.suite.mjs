import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { call, expectStatus, firstCategoryId, getTicket, newTicket, qs, student, uniq } from './helpers.mjs';

describe('02. Заявки студента: создание, просмотр, поиск и фильтры', () => {
  const tag = `QA-${uniq()}`;
  let a;
  let categoryId;
  let ticket;

  before(async () => {
    a = await student('a');
    categoryId = await firstCategoryId(a.token);
  });

  const list = async (params) => expectStatus(await call('GET', `/tickets${qs({ q: tag, ...params })}`, { token: a.token }), 200).data;

  it('создание: статус NEW, автор — студент, в истории запись о создании', async () => {
    ticket = await newTicket(a.token, { title: `${tag} проектор`, room: 'А-305', priority: 'HIGH' });
    assert.equal(ticket.status, 'NEW');
    assert.equal(ticket.priority, 'HIGH');
    assert.equal(ticket.room, 'А-305');
    assert.equal(ticket.creator.id, a.user.id);
    assert.equal(ticket.category.id, categoryId);
    assert.equal(ticket.history.length, 1);
    assert.equal(ticket.history[0].action, 'Заявка создана');
    assert.ok(ticket.history[0].user, 'у записи истории должен быть автор');
  });

  it('приоритет по умолчанию — MEDIUM', async () => {
    const r = expectStatus(
      await call('POST', '/tickets', { token: a.token, body: { title: `${tag} без приоритета`, description: 'Описание теста', categoryId } }),
      201,
    );
    assert.equal(r.data.priority, 'MEDIUM');
  });

  it('аудитория необязательна', async () => {
    const r = expectStatus(
      await call('POST', '/tickets', { token: a.token, body: { title: `${tag} без аудитории`, description: 'Описание теста', categoryId } }),
      201,
    );
    assert.equal(r.data.room, null);
  });

  it('у студента нет действий над новой заявкой, но комментировать можно', async () => {
    assert.deepEqual(ticket.allowedTransitions, []);
    assert.equal(ticket.canAssign, false);
    assert.equal(ticket.canComment, true);
  });

  it('карточка заявки содержит комментарии, файлы и историю', async () => {
    const t = await getTicket(a.token, ticket.id);
    assert.equal(t.id, ticket.id);
    assert.deepEqual(t.comments, []);
    assert.deepEqual(t.attachments, []);
    assert.ok(Array.isArray(t.history));
  });

  it('список содержит заявку, и в нём только заявки этого студента', async () => {
    const all = expectStatus(await call('GET', '/tickets', { token: a.token }), 200).data;
    assert.ok(all.some((t) => t.id === ticket.id));
    assert.ok(all.every((t) => t.creator.id === a.user.id), 'студент видит чужие заявки');
  });

  it('поиск по тексту находит заявку (без учёта регистра)', async () => {
    const found = await list({ q: tag.toLowerCase() });
    assert.ok(found.some((t) => t.id === ticket.id));
  });

  it('поиск по номеру (#id) находит заявку', async () => {
    const found = expectStatus(await call('GET', `/tickets${qs({ q: `#${ticket.id}` })}`, { token: a.token }), 200).data;
    assert.ok(found.some((t) => t.id === ticket.id));
  });

  it('поиск по несуществующему тексту возвращает пустой список', async () => {
    assert.deepEqual(await list({ q: `нет-такого-${uniq()}` }), []);
  });

  it('фильтр по статусу', async () => {
    assert.ok((await list({ status: 'NEW' })).some((t) => t.id === ticket.id));
    assert.deepEqual(await list({ status: 'CLOSED' }), []);
  });

  it('фильтр по приоритету', async () => {
    assert.ok((await list({ priority: 'HIGH' })).some((t) => t.id === ticket.id));
    assert.deepEqual(await list({ priority: 'LOW' }), []);
  });

  it('фильтр по категории', async () => {
    assert.ok((await list({ categoryId })).some((t) => t.id === ticket.id));
    assert.deepEqual(await list({ categoryId: 999999 }), []);
  });

  it('фильтр по аудитории (по части названия)', async () => {
    assert.ok((await list({ room: 'А-30' })).some((t) => t.id === ticket.id));
    assert.deepEqual(await list({ room: 'нет-такой' }), []);
  });

  it('фильтр по датам', async () => {
    const day = (shift) => new Date(Date.now() + shift * 86400000).toISOString().slice(0, 10);
    assert.ok((await list({ dateFrom: day(-1), dateTo: day(1) })).some((t) => t.id === ticket.id));
    assert.deepEqual(await list({ dateFrom: '2999-01-01' }), []);
    assert.deepEqual(await list({ dateTo: '2000-01-01' }), []);
  });

  it('параметр limit ограничивает размер списка', async () => {
    const r = expectStatus(await call('GET', `/tickets${qs({ q: tag, limit: 1 })}`, { token: a.token }), 200);
    assert.equal(r.data.length, 1);
  });

  it('неверные параметры фильтров → 400', async () => {
    for (const params of [{ status: 'FOO' }, { priority: 'URGENT' }, { categoryId: 'abc' }, { dateFrom: '01.02.2026' }, { dateTo: '2026-13-45' }]) {
      expectStatus(await call('GET', `/tickets${qs(params)}`, { token: a.token }), 400);
    }
  });

  it('комментарий добавляется и виден в карточке', async () => {
    const c = expectStatus(await call('POST', `/tickets/${ticket.id}/comments`, { token: a.token, body: { text: 'Добавляю подробности' } }), 201);
    assert.equal(c.data.text, 'Добавляю подробности');
    assert.ok(c.data.author.fullName);
    const t = await getTicket(a.token, ticket.id);
    assert.equal(t.comments.length, 1);
  });

  it('пустой и слишком длинный комментарий → 400', async () => {
    expectStatus(await call('POST', `/tickets/${ticket.id}/comments`, { token: a.token, body: { text: '   ' } }), 400);
    expectStatus(await call('POST', `/tickets/${ticket.id}/comments`, { token: a.token, body: { text: 'я'.repeat(2001) } }), 400);
  });
});
