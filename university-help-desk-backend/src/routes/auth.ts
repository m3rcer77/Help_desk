import { Router } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { JWT_EXPIRES_IN, JWT_SECRET } from '../lib/config';
import { asyncHandler, HttpError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { rateLimit } from '../lib/rateLimit';
import { requireEmail, requirePassword, requireString } from '../lib/validate';

const router = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Слишком много попыток входа. Повторите через 15 минут.',
});
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  message: 'Слишком много регистраций с этого адреса. Повторите позже.',
});

// Хеш-пустышка: время ответа не выдаёт, существует ли email.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

function issueToken(user: { id: number; role: string }): string {
  return jwt.sign({ id: user.id, role: user.role }, JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  });
}

const publicUser = (u: { id: number; email: string; fullName: string; role: string }) => ({
  id: u.id,
  email: u.email,
  fullName: u.fullName,
  role: u.role,
});

/**
 * @swagger
 * /api/auth/register:
 *   post:
 *     summary: Регистрация студента (роль всегда STUDENT)
 *     tags: [Auth]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               email: { type: string, example: student@test.ru }
 *               password: { type: string, example: "12345678" }
 *               fullName: { type: string, example: Иван Студент }
 *     responses:
 *       201: { description: "Пользователь создан, возвращает token и user" }
 *       400: { description: Ошибка валидации }
 *       409: { description: Email уже занят }
 */
router.post(
  '/register',
  registerLimiter,
  asyncHandler(async (req, res) => {
    const email = requireEmail(req.body?.email);
    const password = requirePassword(req.body?.password);
    const fullName = requireString(req.body?.fullName, 'имя', 2, 100);

    const exists = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (exists) throw new HttpError(409, 'Пользователь с таким email уже существует');

    // Роль из тела запроса игнорируется намеренно: администратора создаёт только seed.
    const user = await prisma.user.create({
      data: { email, password: await bcrypt.hash(password, 10), fullName, role: 'STUDENT' },
    });

    res.status(201).json({ token: issueToken(user), user: publicUser(user) });
  }),
);

/**
 * @swagger
 * /api/auth/login:
 *   post:
 *     summary: Авторизация (возвращает JWT)
 *     tags: [Auth]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               email: { type: string, example: student@test.ru }
 *               password: { type: string, example: "12345678" }
 *     responses:
 *       200: { description: "token и user" }
 *       401: { description: Неверный email или пароль }
 */
router.post(
  '/login',
  loginLimiter,
  asyncHandler(async (req, res) => {
    const email = requireEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    const user = await prisma.user.findUnique({ where: { email } });
    const ok = await bcrypt.compare(password, user ? user.password : DUMMY_HASH);
    if (!user || !ok) throw new HttpError(401, 'Неверный email или пароль');

    res.json({ token: issueToken(user), user: publicUser(user) });
  }),
);

export default router;
