import bcrypt from 'bcrypt';
import './lib/config';
import { prisma } from './lib/prisma';

const DEFAULT_CATEGORIES = ['Оборудование', 'Интернет', 'Учётная запись', 'Программное обеспечение', 'Другое'];

async function ensureUser(email: string, password: string, fullName: string, role: 'STUDENT' | 'STAFF' | 'ADMIN') {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return; // пароль и роль существующих пользователей не трогаем
  await prisma.user.create({
    data: { email, fullName, role, password: await bcrypt.hash(password, 10) },
  });
  console.log(`seed: создан пользователь ${email} (${role})`);
}

async function main() {
  for (const name of DEFAULT_CATEGORIES) {
    await prisma.category.upsert({ where: { name }, update: {}, create: { name } });
  }

  const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || '';
  if (adminEmail && adminPassword.length >= 8) {
    await ensureUser(adminEmail, adminPassword, 'Администратор', 'ADMIN');
  } else {
    console.warn('seed: ADMIN_EMAIL/ADMIN_PASSWORD не заданы (пароль ≥ 8 символов) — администратор не создан');
  }

  const demoPassword = process.env.DEMO_PASSWORD || '';
  if (process.env.SEED_DEMO === 'true' && demoPassword.length >= 8) {
    await ensureUser('staff@university.ru', demoPassword, 'Иван Петров', 'STAFF');
    await ensureUser('student@university.ru', demoPassword, 'Анна Смирнова', 'STUDENT');
  }
}

main()
  .catch((e) => {
    console.error('seed: ошибка', e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
