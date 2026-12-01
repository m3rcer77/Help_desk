// Точка входа: подключает все наборы тестов в нужном порядке и запускает их одним процессом.
// Запуск:  cd tests && npm test
import './preflight.mjs';
import { API, hasAdmin, hasStaff } from './helpers.mjs';

console.log(`\nAPI: ${API}`);
console.log(`Сотрудник: ${hasStaff ? 'данные найдены' : 'НЕТ данных — часть тестов будет пропущена'}`);
console.log(`Администратор: ${hasAdmin ? 'данные найдены' : 'НЕТ данных — часть тестов будет пропущена'}\n`);

import './00-preconditions.suite.mjs';
import './auth.suite.mjs';
import './tickets.suite.mjs';
import './validation.suite.mjs';
import './permissions.suite.mjs';
import './workflow.suite.mjs';
import './files.suite.mjs';
import './admin.suite.mjs';
import './security.suite.mjs';
