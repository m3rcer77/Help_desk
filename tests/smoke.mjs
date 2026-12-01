// Сквозная проверка API: права ролей, статусы, файлы, устойчивость к плохим данным.
// Запуск (нужен Node 18+ и запущенный проект):
//   set -a; source .env; set +a
//   STAFF_EMAIL=staff@university.ru STAFF_PASSWORD=$DEMO_PASSWORD node tests/smoke.mjs
// Переменные: API_URL (по умолчанию http://localhost:8000/api), ADMIN_EMAIL, ADMIN_PASSWORD, STAFF_EMAIL, STAFF_PASSWORD
const API = process.env.API_URL || 'http://localhost:8000/api';
const run = Date.now();
let failed = 0;
let passed = 0;

function check(name, condition, details = '') {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name} ${details}`);
  }
}

async function call(method, path, { token, body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${API}${path}`, { method, headers, body: payload });
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : null;
  return { status: res.status, data, type };
}

async function login(email, password) {
  const r = await call('POST', '/auth/login', { body: { email, password } });
  return r.status === 200 ? r.data : null;
}

// 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const fileForm = (bytes, type, name) => {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type }), name);
  return form;
};

console.log(`API: ${API}`);

console.log('Здоровье и безопасность регистрации');
const health = await call('GET', '/health');
check('GET /health отвечает 200', health.status === 200);

const regA = await call('POST', '/auth/register', {
  body: { email: `a${run}@test.ru`, password: 'password123', fullName: 'Студент А', role: 'ADMIN' },
});
check('регистрация проходит (201)', regA.status === 201, JSON.stringify(regA.data));
check('role из тела игнорируется, создаётся STUDENT', regA.data?.user?.role === 'STUDENT');
const dup = await call('POST', '/auth/register', { body: { email: `a${run}@test.ru`, password: 'password123', fullName: 'Дубль' } });
check('повторный email → 409', dup.status === 409);
const weak = await call('POST', '/auth/register', { body: { email: `w${run}@test.ru`, password: '123', fullName: 'Слабый' } });
check('короткий пароль → 400', weak.status === 400);
const badLogin = await call('POST', '/auth/login', { body: { email: `a${run}@test.ru`, password: 'wrong-password' } });
check('неверный пароль → 401', badLogin.status === 401);

const regB = await call('POST', '/auth/register', { body: { email: `b${run}@test.ru`, password: 'password123', fullName: 'Студент Б' } });
const A = regA.data.token;
const B = regB.data.token;

console.log('Доступ без токена и по ролям');
check('GET /tickets без токена → 401', (await call('GET', '/tickets')).status === 401);
check('GET /stats студенту → 403', (await call('GET', '/stats', { token: A })).status === 403);
check('GET /users студенту → 403', (await call('GET', '/users', { token: A })).status === 403);
check('POST /categories студенту → 403', (await call('POST', '/categories', { token: A, body: { name: 'Взлом' } })).status === 403);

console.log('Заявки студента');
const cats = await call('GET', '/categories', { token: A });
check('категории загружаются (seed)', cats.status === 200 && cats.data.length > 0);
const categoryId = cats.data?.[0]?.id;

const created = await call('POST', '/tickets', {
  token: A,
  body: { title: 'Не работает проектор', description: 'Изображения нет', priority: 'HIGH', room: '305', categoryId },
});
check('создание заявки (201), статус NEW', created.status === 201 && created.data.status === 'NEW', JSON.stringify(created.data));
const ticketId = created.data?.id;

for (const [label, body] of [
  ['неверный priority', { title: 'Тест', description: 'Описание', priority: 'URGENT', categoryId }],
  ['без categoryId', { title: 'Тест', description: 'Описание' }],
  ['пустой заголовок', { title: ' ', description: 'Описание', categoryId }],
  ['несуществующая категория', { title: 'Тест', description: 'Описание', categoryId: 999999 }],
]) {
  const r = await call('POST', '/tickets', { token: A, body });
  check(`${label} → 400 (а не падение сервера)`, r.status === 400, `status=${r.status}`);
}
check('GET /tickets/abc → 400', (await call('GET', '/tickets/abc', { token: A })).status === 400);
check('сервер жив после плохих запросов', (await call('GET', '/health')).status === 200);

console.log('Изоляция студентов');
check('чужую заявку читать нельзя → 404', (await call('GET', `/tickets/${ticketId}`, { token: B })).status === 404);
const listB = await call('GET', '/tickets', { token: B });
check('в списке студента Б нет чужих заявок', listB.status === 200 && !listB.data.some((t) => t.id === ticketId));
check('чужую заявку комментировать нельзя → 404', (await call('POST', `/tickets/${ticketId}/comments`, { token: B, body: { text: 'Привет' } })).status === 404);

console.log('Комментарии и файлы');
const comment = await call('POST', `/tickets/${ticketId}/comments`, { token: A, body: { text: 'Добавляю подробности' } });
check('автор комментирует заявку (201)', comment.status === 201);
const upload = await call('POST', `/tickets/${ticketId}/attachments`, { token: A, form: fileForm(PNG, 'image/png', 'фото.png') });
check('загрузка PNG (201)', upload.status === 201, JSON.stringify(upload.data));
const fake = await call('POST', `/tickets/${ticketId}/attachments`, {
  token: A,
  form: fileForm(Buffer.from('<script>alert(1)</script>'), 'image/png', 'evil.png'),
});
check('HTML под видом PNG отклоняется → 400', fake.status === 400, `status=${fake.status}`);
const wrongType = await call('POST', `/tickets/${ticketId}/attachments`, { token: A, form: fileForm(Buffer.from('hi'), 'text/html', 'x.html') });
check('неразрешённый тип → 400', wrongType.status === 400);
const dl = await fetch(`${API}/attachments/${upload.data?.id}/download`, { headers: { Authorization: `Bearer ${A}` } });
check('автор скачивает файл (image/png)', dl.status === 200 && dl.headers.get('content-type') === 'image/png');
const dlB = await fetch(`${API}/attachments/${upload.data?.id}/download`, { headers: { Authorization: `Bearer ${B}` } });
check('чужой файл скачать нельзя → 404', dlB.status === 404);
const dlAnon = await fetch(`${API}/attachments/${upload.data?.id}/download`);
check('файл без токена → 401', dlAnon.status === 401);

console.log('Жизненный цикл заявки');
check('студент не может взять в работу → 403', (await call('PATCH', `/tickets/${ticketId}`, { token: A, body: { status: 'IN_PROGRESS' } })).status === 403);
check('студент не может назначать исполнителя → 403', (await call('PATCH', `/tickets/${ticketId}`, { token: A, body: { assignedToId: 1 } })).status === 403);

const staffEmail = process.env.STAFF_EMAIL;
const staffPassword = process.env.STAFF_PASSWORD;
if (staffEmail && staffPassword) {
  const staff = await login(staffEmail, staffPassword);
  check('сотрудник входит', Boolean(staff));
  const S = staff?.token;
  if (S) {
    check('NEW → RESOLVED запрещён (перескок статуса) → 403', (await call('PATCH', `/tickets/${ticketId}`, { token: S, body: { status: 'RESOLVED' } })).status === 403);
    const taken = await call('PATCH', `/tickets/${ticketId}`, { token: S, body: { status: 'IN_PROGRESS' } });
    check('сотрудник берёт в работу, становится исполнителем', taken.status === 200 && taken.data.status === 'IN_PROGRESS' && taken.data.assignedTo?.id === staff.user.id, JSON.stringify(taken.data));
    check('студент ещё не может закрыть (не решена) → 403', (await call('PATCH', `/tickets/${ticketId}`, { token: A, body: { status: 'CLOSED' } })).status === 403);
    const resolved = await call('PATCH', `/tickets/${ticketId}`, { token: S, body: { status: 'RESOLVED' } });
    check('сотрудник отмечает решённой', resolved.status === 200 && resolved.data.status === 'RESOLVED');
    const closed = await call('PATCH', `/tickets/${ticketId}`, { token: A, body: { status: 'CLOSED' } });
    check('студент подтверждает и закрывает', closed.status === 200 && closed.data.status === 'CLOSED', JSON.stringify(closed.data));
    check('закрытую заявку менять нельзя → 400', (await call('PATCH', `/tickets/${ticketId}`, { token: S, body: { status: 'IN_PROGRESS' } })).status === 400);
    check('в закрытую заявку комментарии нельзя → 400', (await call('POST', `/tickets/${ticketId}/comments`, { token: A, body: { text: 'ещё' } })).status === 400);
    const detail = await call('GET', `/tickets/${ticketId}`, { token: A });
    check('в истории есть записи с авторами', detail.data?.history?.length >= 4 && detail.data.history.every((h) => h.user));
    const all = await call('GET', '/tickets', { token: S });
    check('сотрудник видит все заявки', all.status === 200 && all.data.some((t) => t.id === ticketId));
    check('сотрудник не видит /stats → 403', (await call('GET', '/stats', { token: S })).status === 403);
  }
} else {
  console.log('  (пропущено: задайте STAFF_EMAIL и STAFF_PASSWORD)');
}

const adminEmail = process.env.ADMIN_EMAIL;
const adminPassword = process.env.ADMIN_PASSWORD;
if (adminEmail && adminPassword) {
  console.log('Администратор');
  const admin = await login(adminEmail, adminPassword);
  check('администратор входит', Boolean(admin));
  const T = admin?.token;
  if (T) {
    const stats = await call('GET', '/stats', { token: T });
    check('статистика доступна администратору', stats.status === 200 && typeof stats.data.total === 'number');
    const name = `Тестовая ${run}`;
    const cat = await call('POST', '/categories', { token: T, body: { name } });
    check('создание категории (201)', cat.status === 201);
    check('дубль категории → 409', (await call('POST', '/categories', { token: T, body: { name } })).status === 409);
    check('удаление пустой категории → 204', (await call('DELETE', `/categories/${cat.data?.id}`, { token: T })).status === 204);
    check('категорию с заявками удалить нельзя → 409', (await call('DELETE', `/categories/${categoryId}`, { token: T })).status === 409);
    const users = await call('GET', '/users', { token: T });
    check('список пользователей', users.status === 200 && users.data.length >= 3);
    check('свою роль менять нельзя → 400', (await call('PATCH', `/users/${admin.user.id}/role`, { token: T, body: { role: 'STUDENT' } })).status === 400);
  }
}

console.log(`\nИтого: ${passed} успешно, ${failed} с ошибками`);
process.exit(failed ? 1 : 0);
