// Выполняется первым: если сервер недоступен, останавливаем прогон с понятным сообщением
// (а не сотней одинаковых ошибок «нет соединения»).
import { API } from './helpers.mjs';

try {
  const res = await fetch(`${API}/health`);
  if (!res.ok) throw new Error(`ответ ${res.status}`);
} catch (e) {
  console.error(`\n✖ Сервер недоступен по адресу ${API} (${e.cause?.code || e.message}).`);
  console.error('  Запустите проект:  docker compose up --build   и повторите тесты.');
  console.error('  Другой адрес API можно задать так:  API_URL=http://localhost:5000/api npm test\n');
  process.exit(1);
}
