import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { call, expectStatus, getTicket, hasStaff, JPEG, newTicket, ORIGIN, PDF, PNG, privileged, student, upload } from './helpers.mjs';

describe('09. Файлы: загрузка, проверка содержимого, защищённая выдача', () => {
  let a;
  let b;
  let ticket;
  let attachment;
  before(async () => {
    a = await student('a');
    b = await student('b');
    ticket = await newTicket(a.token);
  });

  it('загрузка PNG: файл сохраняется, имя на кириллице не портится', async () => {
    const r = expectStatus(await upload(a.token, ticket.id, PNG, 'image/png', 'фото.png'), 201);
    attachment = r.data;
    assert.equal(attachment.fileName, 'фото.png');
    assert.ok(attachment.fileUrl.endsWith('.png'));
    assert.equal(attachment.ticketId, ticket.id);
  });

  it('файл виден в карточке заявки и записан в историю', async () => {
    const t = await getTicket(a.token, ticket.id);
    assert.ok(t.attachments.some((x) => x.id === attachment.id));
    assert.ok(t.history.some((h) => h.action.includes('Добавлен файл')));
  });

  it('автор скачивает файл: тот же набор байт и защитные заголовки', async () => {
    const r = expectStatus(await call('GET', `/attachments/${attachment.id}/download`, { token: a.token }), 200);
    assert.equal(r.type, 'image/png');
    assert.ok(r.buffer.equals(PNG), 'скачанный файл отличается от загруженного');
    assert.ok((r.headers.get('x-content-type-options') || '').includes('nosniff'));
    assert.ok((r.headers.get('content-security-policy') || '').includes('sandbox'));
    assert.ok((r.headers.get('content-disposition') || '').startsWith('inline'));
  });

  it('чужой студент не может скачать файл → 404, без токена → 401', async () => {
    expectStatus(await call('GET', `/attachments/${attachment.id}/download`, { token: b.token }), 404);
    expectStatus(await call('GET', `/attachments/${attachment.id}/download`), 401);
  });

  it('несуществующий и некорректный id вложения → 404 / 400', async () => {
    expectStatus(await call('GET', '/attachments/99999999/download', { token: a.token }), 404);
    expectStatus(await call('GET', '/attachments/abc/download', { token: a.token }), 400);
  });

  it('папка uploads не раздаётся публично', async () => {
    const name = attachment.fileUrl.split('/').pop();
    const r = await call('GET', `${ORIGIN}/uploads/${name}`, { absolute: true });
    assert.ok(!r.type.startsWith('image/'), 'файл доступен по прямой ссылке без авторизации');
    assert.ok(!r.buffer?.equals(PNG), 'файл доступен по прямой ссылке без авторизации');
  });

  it('JPEG и PDF с корректным содержимым принимаются', async () => {
    expectStatus(await upload(a.token, ticket.id, JPEG, 'image/jpeg', 'снимок.jpg'), 201);
    expectStatus(await upload(a.token, ticket.id, PDF, 'application/pdf', 'справка.pdf'), 201);
  });

  const rejected = [
    ['HTML под видом PNG (подмена типа)', Buffer.from('<script>alert(1)</script>'), 'image/png', 'evil.png'],
    ['PNG под видом PDF (тип не совпадает с содержимым)', PNG, 'application/pdf', 'fake.pdf'],
    ['PDF под видом JPEG', PDF, 'image/jpeg', 'fake.jpg'],
    ['пустой файл', Buffer.alloc(0), 'image/png', 'empty.png'],
    ['HTML-файл (запрещённый тип)', Buffer.from('<html></html>'), 'text/html', 'page.html'],
    ['SVG (запрещённый тип)', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml', 'x.svg'],
    ['исполняемый файл', Buffer.from('MZ\x90\x00'), 'application/octet-stream', 'virus.exe'],
  ];
  for (const [name, bytes, type, filename] of rejected) {
    it(`отклоняется: ${name} → 400`, async () => {
      const t = await newTicket(a.token);
      expectStatus(await upload(a.token, t.id, bytes, type, filename), 400);
      const after = await getTicket(a.token, t.id);
      assert.equal(after.attachments.length, 0, 'отклонённый файл попал в заявку');
    });
  }

  it('запрос без файла → 400', async () => {
    const form = new FormData();
    form.append('comment', 'нет файла');
    expectStatus(await call('POST', `/tickets/${ticket.id}/attachments`, { token: a.token, form }), 400);
  });

  it('файл больше 5 МБ → 413', async () => {
    const t = await newTicket(a.token);
    const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024 + 1024)]);
    expectStatus(await upload(a.token, t.id, big, 'image/png', 'big.png'), 413);
  });

  it('к заявке можно прикрепить не больше 5 файлов', async () => {
    const t = await newTicket(a.token);
    for (let i = 1; i <= 5; i += 1) expectStatus(await upload(a.token, t.id, PNG, 'image/png', `f${i}.png`), 201);
    expectStatus(await upload(a.token, t.id, PNG, 'image/png', 'f6.png'), 400);
    const full = await getTicket(a.token, t.id);
    assert.equal(full.attachments.length, 5);
    assert.equal(full.canAttach, false);
  });

  it('сотрудник может прикрепить файл к чужой заявке и скачать файл студента', { skip: hasStaff ? false : 'нет данных сотрудника' }, async () => {
    const staff = await privileged('staff');
    const t = await newTicket(a.token);
    const up = expectStatus(await upload(staff.token, t.id, PNG, 'image/png', 'от-сотрудника.png'), 201);
    expectStatus(await call('GET', `/attachments/${up.data.id}/download`, { token: staff.token }), 200);
    expectStatus(await call('GET', `/attachments/${up.data.id}/download`, { token: a.token }), 200);
  });
});
