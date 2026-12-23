import { Router } from 'express';
import { asyncHandler, HttpError, parseId } from '../lib/http';
import { prisma } from '../lib/prisma';
import { requireString } from '../lib/validate';
import { protect, restrictTo } from '../middleware/authMiddleware';

const router = Router();

/**
 * @swagger
 * /api/categories:
 *   get:
 *     summary: Список категорий (с количеством заявок)
 *     tags: [Categories]
 *     responses:
 *       200: { description: Список категорий }
 */
router.get(
  '/',
  protect,
  asyncHandler(async (_req, res) => {
    const categories = await prisma.category.findMany({
      orderBy: { name: 'asc' },
      include: { _count: { select: { tickets: true } } },
    });
    res.json(categories.map((c) => ({ id: c.id, name: c.name, ticketsCount: c._count.tickets })));
  }),
);

/**
 * @swagger
 * /api/categories:
 *   post:
 *     summary: Создать категорию (ADMIN)
 *     tags: [Categories]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: { type: string, example: Оборудование }
 *     responses:
 *       201: { description: Категория создана }
 *       409: { description: Категория уже существует }
 */
router.post(
  '/',
  protect,
  restrictTo('ADMIN'),
  asyncHandler(async (req, res) => {
    const name = requireString(req.body?.name, 'название', 2, 60);
    const category = await prisma.category.create({ data: { name } });
    res.status(201).json({ id: category.id, name: category.name, ticketsCount: 0 });
  }),
);

/**
 * @swagger
 * /api/categories/{id}:
 *   patch:
 *     summary: Переименовать категорию (ADMIN)
 *     tags: [Categories]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *     responses:
 *       200: { description: Категория обновлена }
 */
router.patch(
  '/:id',
  protect,
  restrictTo('ADMIN'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const name = requireString(req.body?.name, 'название', 2, 60);
    const category = await prisma.category.update({ where: { id }, data: { name } });
    res.json({ id: category.id, name: category.name });
  }),
);

/**
 * @swagger
 * /api/categories/{id}:
 *   delete:
 *     summary: Удалить категорию без заявок (ADMIN)
 *     tags: [Categories]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *     responses:
 *       204: { description: Удалено }
 *       409: { description: В категории есть заявки }
 */
router.delete(
  '/:id',
  protect,
  restrictTo('ADMIN'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const used = await prisma.ticket.count({ where: { categoryId: id } });
    if (used > 0) throw new HttpError(409, 'Нельзя удалить категорию, в которой есть заявки');
    await prisma.category.delete({ where: { id } });
    res.status(204).end();
  }),
);

export default router;
