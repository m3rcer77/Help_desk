import { Router } from 'express';
import { asyncHandler } from '../lib/http';
import { prisma } from '../lib/prisma';
import { protect, restrictTo } from '../middleware/authMiddleware';

const router = Router();

/**
 * @swagger
 * /api/stats:
 *   get:
 *     summary: Статистика по заявкам (ADMIN)
 *     tags: [Stats]
 *     responses:
 *       200: { description: Сводная статистика }
 */
router.get(
  '/',
  protect,
  restrictTo('ADMIN'),
  asyncHandler(async (_req, res) => {
    const [total, unassigned, byStatusRaw, byPriorityRaw, byCategoryRaw, categories] = await Promise.all([
      prisma.ticket.count(),
      prisma.ticket.count({ where: { assignedToId: null, status: { not: 'CLOSED' } } }),
      prisma.ticket.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.ticket.groupBy({ by: ['priority'], _count: { _all: true } }),
      prisma.ticket.groupBy({ by: ['categoryId'], _count: { _all: true } }),
      prisma.category.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    ]);

    const byStatus = { NEW: 0, IN_PROGRESS: 0, RESOLVED: 0, CLOSED: 0 };
    for (const row of byStatusRaw) byStatus[row.status] = row._count._all;

    const byPriority = { LOW: 0, MEDIUM: 0, HIGH: 0 };
    for (const row of byPriorityRaw) byPriority[row.priority] = row._count._all;

    const countByCategory = new Map(byCategoryRaw.map((r) => [r.categoryId, r._count._all]));
    const byCategory = categories.map((c) => ({ id: c.id, name: c.name, count: countByCategory.get(c.id) ?? 0 }));

    res.json({
      total,
      open: byStatus.NEW + byStatus.IN_PROGRESS,
      unassigned,
      byStatus,
      byPriority,
      byCategory,
    });
  }),
);

export default router;
