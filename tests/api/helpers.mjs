// Общие функции для всех наборов тестов.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/* ---------- Настройки: переменные окружения или корневой .env ---------- */
function loadDotEnv(file) {
  const out = {};
  try {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch {
    /* файла .env нет — не страшно, можно передать переменные окружением */
  }
  return out;
}
const dotenv = loadDotEnv(path.resolve(here, '../../.env'));
export const env = (key) => process.env[key] ?? dotenv[key] ?? '';

export const API = (env('API_URL') || 'http://localhost:8000/api').replace(/\/$/, '');
export const ORIGIN = API.replace(/\/api$/, '');

export const creds = {
  admin: { email: env('ADMIN_EMAIL'), password: env('ADMIN_PASSWORD') },
  staff: {
    email: env('STAFF_EMAIL') || 'staff@university.ru',
    password: env('STAFF_PASSWORD') || env('DEMO_PASSWORD'),
  },
};
export const hasAdmin = Boolean(creds.admin.email && creds.admin.password);
export const hasStaff = Boolean(creds.staff.email && creds.staff.password);
export const NO_ADMIN = 'нет ADMIN_EMAIL / ADMIN_PASSWORD (корневой .env или переменные окружения)';
export const NO_STAFF = 'нет данных сотрудника (нужны SEED_DEMO=true и DEMO_PASSWORD в .env)';
export const skipIf = (condition, reason) => (condition ? reason : false);

/* ---------- HTTP ---------- */
/**
 * Универсальный запрос. Возвращает { status, data, buffer, type, headers }.
 * data — разобранный JSON, buffer — тело для не-JSON ответов.
 */
export async function call(method, urlPath, opts = {}) {
  const { token, body, form, raw, headers = {}, allow429 = false, absolute = false } = opts;
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;

  let payload;
  const noBody = method === 'GET' || method === 'HEAD' || method === 'DELETE';
  if (noBody) payload = undefined;
  else if (form) payload = form;
  else if (raw !== undefined) {
    h['Content-Type'] ||= 'application/json';
    payload = raw;
  } else if (body !== undefined) {
    h['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  const url = absolute ? urlPath : `${API}${urlPath}`;
  let res;
  try {
    res = await fetch(url, { method, headers: h, body: payload });
  } catch (e) {
    throw new Error(`Нет соединения с ${url} (${e.cause?.code || e.message}). Запущен ли проект? docker compose up --build`);
  }
  if (res.status === 429 && !allow429) {
    throw new Error(
      'Сервер ответил 429 (слишком много запросов): сработало ограничение частоты на регистрацию или вход. ' +
        'Подождите несколько минут или сбросьте счётчики: docker compose restart backend',
    );
  }

  const type = res.headers.get('content-type') || '';
  let data = null;
  let buffer = null;
  if (type.includes('json')) data = await res.json().catch(() => null);
  else buffer = Buffer.from(await res.arrayBuffer());
  return { status: res.status, data, buffer, type, headers: res.headers };
}

export function expectStatus(r, code) {
  const info = r.data ? JSON.stringify(r.data).slice(0, 300) : r.type || 'пустое тело';
  assert.equal(r.status, code, `Ожидали HTTP ${code}, получили ${r.status}. Ответ: ${info}`);
  return r;
}

export const qs = (params) => {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : '';
};

/** Есть ли в объекте (на любой глубине) ключ с таким именем. */
export function hasKey(value, key) {
  if (Array.isArray(value)) return value.some((v) => hasKey(v, key));
  if (value && typeof value === 'object') return Object.entries(value).some(([k, v]) => k === key || hasKey(v, key));
  return false;
}

export const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const sorted = (arr) => [...arr].sort();

/* ---------- Пользователи для тестов ----------
   Студенты A и B создаются один раз и сохраняются в tests/.cache.json,
   чтобы не упираться в ограничение числа регистраций и входов (при сбросе базы создаются заново). */
const CACHE_FILE = path.resolve(here, '../.cache.json');
const readCache = () => {
  try {
    return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
  } catch {
    return {};
  }
};
const writeCache = (cache) => {
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2));
  } catch {
    /* кэш — только оптимизация */
  }
};
const sessions = new Map();

async function sessionFromToken(token) {
  if (!token) return null;
  const r = await call('GET', '/users/me', { token });
  return r.status === 200 ? { token, user: r.data } : null;
}

async function loginSession(cache, key, email, password) {
  const r = await call('POST', '/auth/login', { body: { email, password } });
  if (r.status !== 200) return null;
  cache[key] = { ...(cache[key] || {}), email, password, token: r.data.token };
  writeCache(cache);
  return { token: r.data.token, user: r.data.user };
}

/** Студент 'a' или 'b'. */
export async function student(key) {
  if (sessions.has(key)) return sessions.get(key);
  const cache = readCache();
  let s = null;

  const saved = cache[key];
  if (saved) {
    s = await sessionFromToken(saved.token);
    if (!s) s = await loginSession(cache, key, saved.email, saved.password);
    // Если роль студента осталась изменённой после прерванного прогона — заводим нового.
    if (s && s.user.role !== 'STUDENT') s = null;
  }
  if (!s) {
    const email = `qa-${key}-${Date.now()}@test.ru`;
    const password = 'password123';
    const r = await call('POST', '/auth/register', { body: { email, password, fullName: `QA Студент ${key.toUpperCase()}` } });
    expectStatus(r, 201);
    cache[key] = { email, password, token: r.data.token };
    writeCache(cache);
    s = { token: r.data.token, user: r.data.user };
  }
  sessions.set(key, s);
  return s;
}

/** Сотрудник ('staff') или администратор ('admin'); null, если данных для входа нет. */
export async function privileged(role) {
  if (sessions.has(role)) return sessions.get(role);
  const { email, password } = creds[role];
  if (!email || !password) return null;

  const cache = readCache();
  let s = await sessionFromToken(cache[role]?.token);
  if (s && s.user.email !== email.toLowerCase()) s = null;
  if (!s) s = await loginSession(cache, role, email, password);
  if (!s) {
    throw new Error(
      `Не удалось войти как ${role} (${email}). Проверьте пароль в .env и что демо-пользователи созданы (SEED_DEMO=true).`,
    );
  }
  sessions.set(role, s);
  return s;
}

/* ---------- Заявки ---------- */
export async function firstCategoryId(token) {
  const r = expectStatus(await call('GET', '/categories', { token }), 200);
  assert.ok(r.data.length > 0, 'В базе нет категорий (не выполнен seed?)');
  return r.data[0].id;
}

export async function newTicket(token, over = {}) {
  const categoryId = over.categoryId ?? (await firstCategoryId(token));
  const r = await call('POST', '/tickets', {
    token,
    body: {
      title: `QA ${uniq()}`,
      description: 'Описание проблемы для автотеста',
      priority: 'MEDIUM',
      room: '101',
      categoryId,
      ...over,
    },
  });
  expectStatus(r, 201);
  return r.data;
}

export const patchTicket = (token, id, body) => call('PATCH', `/tickets/${id}`, { token, body });
export const getTicket = async (token, id) => expectStatus(await call('GET', `/tickets/${id}`, { token }), 200).data;

/* ---------- Файлы ---------- */
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
export const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');

export const fileForm = (bytes, type, name) => {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type }), name);
  return form;
};
export const upload = (token, ticketId, bytes, type, name) =>
  call('POST', `/tickets/${ticketId}/attachments`, { token, form: fileForm(bytes, type, name) });
