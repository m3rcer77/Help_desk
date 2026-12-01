import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { call, expectStatus, student, uniq } from './helpers.mjs';

describe('01. Регистрация и вход', () => {
  const run = uniq();
  const email = `qa-reg-${run}@test.ru`;
  const password = 'password123';

  // Внимание: на регистрацию и вход действует ограничение частоты (20 регистраций в час,
  // 30 входов за 15 минут с одного адреса), поэтому запросов здесь намеренно мало.
  it('регистрация создаёт студента и возвращает токен без пароля', async () => {
    const r = expectStatus(await call('POST', '/auth/register', { body: { email, password, fullName: 'QA Регистрация' } }), 201);
    assert.ok(r.data.token, 'нет токена');
    assert.equal(r.data.user.email, email);
    assert.equal(r.data.user.role, 'STUDENT');
    assert.equal('password' in r.data.user, false, 'пароль не должен возвращаться');
  });

  it('поле role в запросе игнорируется: стать администратором при регистрации нельзя', async () => {
    const r = expectStatus(
      await call('POST', '/auth/register', {
        body: { email: `qa-evil-${run}@test.ru`, password, fullName: 'QA Хакер', role: 'ADMIN' },
      }),
      201,
    );
    assert.equal(r.data.user.role, 'STUDENT');
  });

  it('повторная регистрация того же email → 409', async () => {
    expectStatus(await call('POST', '/auth/register', { body: { email, password, fullName: 'QA Дубль' } }), 409);
  });

  it('слишком короткий пароль → 400', async () => {
    expectStatus(await call('POST', '/auth/register', { body: { email: `qa-weak-${run}@test.ru`, password: '123', fullName: 'QA Слабый' } }), 400);
  });

  it('некорректный email → 400', async () => {
    expectStatus(await call('POST', '/auth/register', { body: { email: 'not-an-email', password, fullName: 'QA' } }), 400);
  });

  it('вход с верными данными выдаёт токен', async () => {
    const r = expectStatus(await call('POST', '/auth/login', { body: { email, password } }), 200);
    assert.ok(r.data.token);
    assert.equal(r.data.user.email, email);
  });

  it('неверный пароль → 401', async () => {
    expectStatus(await call('POST', '/auth/login', { body: { email, password: 'wrong-password' } }), 401);
  });

  it('несуществующий email → 401 с тем же сообщением (нельзя узнать, есть ли такой email)', async () => {
    const wrong = await call('POST', '/auth/login', { body: { email, password: 'wrong-password' } });
    const unknown = expectStatus(await call('POST', '/auth/login', { body: { email: `nobody-${run}@test.ru`, password: 'whatever123' } }), 401);
    assert.equal(unknown.data.error, wrong.data.error);
  });

  it('вход без email → 400', async () => {
    expectStatus(await call('POST', '/auth/login', { body: { password } }), 400);
  });
});

describe('01b. Токен и профиль', () => {
  it('GET /users/me возвращает профиль без пароля', async () => {
    const a = await student('a');
    const r = expectStatus(await call('GET', '/users/me', { token: a.token }), 200);
    assert.equal(r.data.id, a.user.id);
    assert.equal(r.data.role, 'STUDENT');
    assert.equal('password' in r.data, false);
  });

  it('без токена → 401', async () => {
    expectStatus(await call('GET', '/users/me'), 401);
  });

  it('мусорный токен → 401', async () => {
    expectStatus(await call('GET', '/users/me', { token: 'garbage.token.value' }), 401);
  });

  it('другая схема авторизации (Basic) → 401', async () => {
    expectStatus(await call('GET', '/users/me', { headers: { Authorization: 'Basic YTpi' } }), 401);
  });

  it('токен с испорченной подписью → 401', async () => {
    const a = await student('a');
    const [h, p, s] = a.token.split('.');
    const flipped = (s[0] === 'A' ? 'B' : 'A') + s.slice(1);
    expectStatus(await call('GET', '/users/me', { token: `${h}.${p}.${flipped}` }), 401);
  });

  it('подделанные данные в токене (роль ADMIN) при старой подписи → 401', async () => {
    const a = await student('a');
    const [h, , s] = a.token.split('.');
    const forged = Buffer.from(JSON.stringify({ id: a.user.id, role: 'ADMIN' })).toString('base64url');
    expectStatus(await call('GET', '/users/me', { token: `${h}.${forged}.${s}` }), 401);
  });

  it('токен без подписи (alg: none) → 401', async () => {
    const a = await student('a');
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ id: a.user.id, role: 'ADMIN' })).toString('base64url');
    expectStatus(await call('GET', '/users/me', { token: `${header}.${payload}.` }), 401);
  });

  it('смена имени профиля работает и проверяет длину', async () => {
    const a = await student('a');
    const original = a.user.fullName;
    try {
      const ok = expectStatus(await call('PATCH', '/users/me', { token: a.token, body: { fullName: 'QA Новое Имя' } }), 200);
      assert.equal(ok.data.fullName, 'QA Новое Имя');
      expectStatus(await call('PATCH', '/users/me', { token: a.token, body: { fullName: 'А' } }), 400);
      expectStatus(await call('PATCH', '/users/me', { token: a.token, body: {} }), 400);
    } finally {
      await call('PATCH', '/users/me', { token: a.token, body: { fullName: original } });
    }
  });
});
