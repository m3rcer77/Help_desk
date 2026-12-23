import { Router } from 'express';
import { asyncHandler, HttpError, parseId } from '../lib/http';
import { prisma } from '../lib/prisma';
import { oneOf, requireString } from '../lib/validate';
import { AuthRequest, protect, restrictTo } from '../middleware/authMiddleware';

const router = Router();

const profileSelect = { id: true, email: true, fullName: true, role: true } as const;

/**
 * @swagger
 * /api/users/me:
 *   get:
 *     summary: Текущий пользователь
 *     tags: [Users]
 *     responses:
 *       200: { description: Данные профиля }
 */
router.get(
  '/me',
  protect,
  asyncHandler<AuthRequest>(async (req, res) => {
    const user = await prisma.user.findUnique({ where: { id: req.user!.id }, select: profileSelect });
    res.json(user);
  }),
);

/**
 * @swagger
 * /api/users/me:
 *   patch:
 *     summary: Изменить своё имя
 *     tags: [Users]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               fullName: { type: string, example: Новое Имя }
 *     responses:
 *       200: { description: Профиль обновлён }
 */
router.patch(
  '/me',
  protect,
  asyncHandler<AuthRequest>(async (req, res) => {
    const fullName = requireString(req.body?.fullName, 'имя', 2, 100);
    const user = await prisma.user.update({
      where: { id: req.user!.id },
      data: { fullName },
      select: profileSelect,
    });
    res.json(user);
  }),
);

/**
 * @swagger
 * /api/users/staff:
 *   get:
 *     summary: Сотрудники и администраторы (для назначения исполнителя)
 *     tags: [Users]
 *     responses:
 *       200: { description: Список исполнителей }
 */
router.get(
  '/staff',
  protect,
  restrictTo('STAFF', 'ADMIN'),
  asyncHandler(async (_req, res) => {
    const users = await prisma.user.findMany({
      where: { role: { in: ['STAFF', 'ADMIN'] } },
      select: { id: true, fullName: true, role: true },
      orderBy: { fullName: 'asc' },
    });
    res.json(users);
  }),
);

/**
 * @swagger
 * /api/users:
 *   get:
 *     summary: Все пользователи (ADMIN)
 *     tags: [Users]
 *     responses:
 *       200: { description: Список пользователей }
 */
router.get(
  '/',
  protect,
  restrictTo('ADMIN'),
  asyncHandler(async (_req, res) => {
    const users = await prisma.user.findMany({
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        createdAt: true,
        _count: { select: { ticketsCreated: true, ticketsAssigned: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    res.json(
      users.map((u) => ({
        id: u.id,
        email: u.email,
        fullName: u.fullName,
        role: u.role,
        createdAt: u.createdAt,
        ticketsCreated: u._count.ticketsCreated,
        ticketsAssigned: u._count.ticketsAssigned,
      })),
    );
  }),
);

/**
 * @swagger
 * /api/users/{id}/role:
 *   patch:
 *     summary: Сменить роль пользователя (ADMIN, кроме самого себя)
 *     tags: [Users]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               role: { type: string, enum: [STUDENT, STAFF, ADMIN] }
 *     responses:
 *       200: { description: Роль изменена }
 */
router.patch(
  '/:id/role',
  protect,
  restrictTo('ADMIN'),
  asyncHandler<AuthRequest>(async (req, res) => {
    const id = parseId(req.params.id);
    const role = oneOf(req.body?.role, ['STUDENT', 'STAFF', 'ADMIN'] as const, 'роль');
    if (id === req.user!.id) throw new HttpError(400, 'Нельзя менять собственную роль');
    const user = await prisma.user.update({ where: { id }, data: { role }, select: profileSelect });
    res.json(user);
  }),
);

export default router;
