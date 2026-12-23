import { Router } from 'express';
import type { Prisma, TicketStatus } from '@prisma/client';
import { asyncHandler, HttpError, parseId } from '../lib/http';
import { prisma } from '../lib/prisma';
import { allowedTransitions, STATUS_LABELS } from '../lib/workflow';
import { oneOf, optionalString, requireString } from '../lib/validate';
import { AuthRequest, protect } from '../middleware/authMiddleware';
import { detectMime, removeFileQuietly, uploadSingle } from '../middleware/uploadMiddleware';

const router = Router();

const STATUSES = ['NEW', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'] as const;
const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH'] as const;
const MAX_ATTACHMENTS = 5;

const isStaff = (role: string) => role === 'STAFF' || role === 'ADMIN';

/** Студент видит только свои заявки; чужая заявка для него — «не найдена». */
function assertAccess(user: NonNullable<AuthRequest['user']>, ticket: { creatorId: number }): void {
  if (user.role === 'STUDENT' && ticket.creatorId !== user.id) {
    throw new HttpError(404, 'Заявка не найдена');
  }
}

/** Полная карточка заявки + доступные текущему пользователю действия. */
async function loadTicketDetail(ticketId: number, user: NonNullable<AuthRequest['user']>) {
  const ticket = await prisma.ticket.findUnique({
    where: { id: ticketId },
    include: {
      category: true,
      creator: { select: { id: true, fullName: true, email: true } },
      assignedTo: { select: { id: true, fullName: true } },
      comments: {
        orderBy: { createdAt: 'asc' },
        include: { author: { select: { fullName: true, role: true } } },
      },
      history: {
        orderBy: { createdAt: 'asc' },
        include: { user: { select: { fullName: true } } },
      },
      attachments: { orderBy: { createdAt: 'asc' } },
    },
  });
  if (!ticket) throw new HttpError(404, 'Заявка не найдена');
  assertAccess(user, ticket);

  const isOwner = ticket.creatorId === user.id;
  return {
    ...ticket,
    allowedTransitions: allowedTransitions(user.role, ticket.status, isOwner),
    canAssign: isStaff(user.role) && ticket.status !== 'CLOSED',
    canComment: ticket.status !== 'CLOSED',
    canAttach: ticket.status !== 'CLOSED' && ticket.attachments.length < MAX_ATTACHMENTS && (isOwner || isStaff(user.role)),
  };
}

function parseDate(value: unknown, label: string, endOfDay: boolean): Date | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, `Некорректная дата в поле «${label}» (нужен формат ГГГГ-ММ-ДД)`);
  }
  const d = new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`);
  if (Number.isNaN(d.getTime())) throw new HttpError(400, `Некорректная дата в поле «${label}»`);
  return d;
}

/**
 * @swagger
 * /api/tickets:
 *   get:
 *     summary: Список заявок с фильтрами (студент видит только свои)
 *     tags: [Tickets]
 *     parameters:
 *       - { in: query, name: status, schema: { type: string, enum: [NEW, IN_PROGRESS, RESOLVED, CLOSED] } }
 *       - { in: query, name: priority, schema: { type: string, enum: [LOW, MEDIUM, HIGH] } }
 *       - { in: query, name: categoryId, schema: { type: integer } }
 *       - { in: query, name: room, schema: { type: string } }
 *       - { in: query, name: q, description: "Поиск по номеру, заголовку, описанию, аудитории", schema: { type: string } }
 *       - { in: query, name: dateFrom, schema: { type: string, example: "2026-11-01" } }
 *       - { in: query, name: dateTo, schema: { type: string, example: "2026-11-30" } }
 *       - { in: query, name: assignedToId, description: "id, me или none", schema: { type: string } }
 *       - { in: query, name: mine, description: "true — только созданные мной", schema: { type: boolean } }
 *       - { in: query, name: limit, schema: { type: integer, default: 200, maximum: 500 } }
 *     responses:
 *       200: { description: Список заявок }
 */
router.get(
  '/',
  protect,
  asyncHandler<AuthRequest>(async (req, res) => {
    const user = req.user!;
    const { status, priority, categoryId, room, q, dateFrom, dateTo, assignedToId, mine, limit } = req.query;

    const where: Prisma.TicketWhereInput = {};
    if (status) where.status = oneOf(status, STATUSES, 'status');
    if (priority) where.priority = oneOf(priority, PRIORITIES, 'priority');
    if (categoryId) where.categoryId = parseId(categoryId, 'categoryId');
    if (typeof room === 'string' && room.trim()) {
      where.room = { contains: room.trim().slice(0, 50), mode: 'insensitive' };
    }

    const from = parseDate(dateFrom, 'dateFrom', false);
    const to = parseDate(dateTo, 'dateTo', true);
    if (from || to) where.createdAt = { ...(from && { gte: from }), ...(to && { lte: to }) };

    if (assignedToId === 'none') where.assignedToId = null;
    else if (assignedToId === 'me') where.assignedToId = user.id;
    else if (assignedToId) where.assignedToId = parseId(assignedToId, 'assignedToId');

    if (typeof q === 'string' && q.trim()) {
      const term = q.trim().replace(/^#/, '').slice(0, 100);
      const or: Prisma.TicketWhereInput[] = [
        { title: { contains: term, mode: 'insensitive' } },
        { description: { contains: term, mode: 'insensitive' } },
        { room: { contains: term, mode: 'insensitive' } },
      ];
      if (/^\d{1,9}$/.test(term)) or.push({ id: Number(term) });
      where.OR = or;
    }

    // Права: студент всегда ограничен своими заявками, что бы ни пришло в query.
    if (user.role === 'STUDENT' || mine === 'true') where.creatorId = user.id;

    const take = Math.min(Math.max(Number(limit) || 200, 1), 500);

    const tickets = await prisma.ticket.findMany({
      where,
      take,
      orderBy: { createdAt: 'desc' },
      include: {
        category: true,
        creator: { select: { id: true, fullName: true } },
        assignedTo: { select: { id: true, fullName: true } },
        _count: { select: { comments: true, attachments: true } },
      },
    });
    res.json(tickets);
  }),
);

/**
 * @swagger
 * /api/tickets:
 *   post:
 *     summary: Создать заявку
 *     tags: [Tickets]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               title: { type: string, example: Не работает проектор }
 *               description: { type: string, example: Проектор включается, но изображения нет }
 *               priority: { type: string, enum: [LOW, MEDIUM, HIGH], example: MEDIUM }
 *               room: { type: string, example: "305" }
 *               categoryId: { type: integer, example: 1 }
 *     responses:
 *       201: { description: Заявка создана }
 *       400: { description: Ошибка валидации }
 */
router.post(
  '/',
  protect,
  asyncHandler<AuthRequest>(async (req, res) => {
    const user = req.user!;
    const title = requireString(req.body?.title, 'заголовок', 3, 120);
    const description = requireString(req.body?.description, 'описание', 5, 5000);
    const priority = req.body?.priority === undefined ? 'MEDIUM' : oneOf(req.body.priority, PRIORITIES, 'приоритет');
    const room = optionalString(req.body?.room, 'аудитория', 50);
    const categoryId = parseId(req.body?.categoryId, 'categoryId');

    const category = await prisma.category.findUnique({ where: { id: categoryId }, select: { id: true } });
    if (!category) throw new HttpError(400, 'Категория не найдена');

    const created = await prisma.ticket.create({
      data: {
        title,
        description,
        priority,
        room,
        categoryId,
        creatorId: user.id,
        history: { create: { action: 'Заявка создана', userId: user.id } },
      },
    });
    res.status(201).json(await loadTicketDetail(created.id, user));
  }),
);

/**
 * @swagger
 * /api/tickets/{id}:
 *   get:
 *     summary: Заявка целиком (комментарии, файлы, история, доступные действия)
 *     tags: [Tickets]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *     responses:
 *       200: { description: Данные заявки }
 *       404: { description: Заявка не найдена }
 */
router.get(
  '/:id',
  protect,
  asyncHandler<AuthRequest>(async (req, res) => {
    res.json(await loadTicketDetail(parseId(req.params.id), req.user!));
  }),
);

/**
 * @swagger
 * /api/tickets/{id}:
 *   patch:
 *     summary: Сменить статус и/или исполнителя (допустимые переходы зависят от роли)
 *     tags: [Tickets]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               status: { type: string, enum: [NEW, IN_PROGRESS, RESOLVED, CLOSED] }
 *               assignedToId: { type: integer, nullable: true }
 *     responses:
 *       200: { description: Заявка обновлена }
 *       403: { description: Переход недоступен для вашей роли }
 */
router.patch(
  '/:id',
  protect,
  asyncHandler<AuthRequest>(async (req, res) => {
    const user = req.user!;
    const ticketId = parseId(req.params.id);
    const body = req.body ?? {};

    const ticket = await prisma.ticket.findUnique({ where: { id: ticketId } });
    if (!ticket) throw new HttpError(404, 'Заявка не найдена');
    assertAccess(user, ticket);

    const wantsStatus = body.status !== undefined;
    const wantsAssign = body.assignedToId !== undefined;
    if (!wantsStatus && !wantsAssign) throw new HttpError(400, 'Нужно передать status или assignedToId');
    if (ticket.status === 'CLOSED') throw new HttpError(400, 'Нельзя изменить закрытую заявку');

    const history: { action: string; userId: number }[] = [];
    const data: Prisma.TicketUncheckedUpdateInput = {};
    let nextAssignee = ticket.assignedToId;

    if (wantsAssign) {
      if (!isStaff(user.role)) throw new HttpError(403, 'Назначать исполнителя могут только сотрудники');
      if (body.assignedToId === null) {
        nextAssignee = null;
        history.push({ action: 'Исполнитель снят', userId: user.id });
      } else {
        const assigneeId = parseId(body.assignedToId, 'assignedToId');
        const assignee = await prisma.user.findUnique({
          where: { id: assigneeId },
          select: { id: true, fullName: true, role: true },
        });
        if (!assignee || !isStaff(assignee.role)) {
          throw new HttpError(400, 'Исполнителем может быть только сотрудник или администратор');
        }
        if (assignee.id !== ticket.assignedToId) {
          nextAssignee = assignee.id;
          history.push({ action: `Назначен исполнитель: ${assignee.fullName}`, userId: user.id });
        }
      }
    }

    if (wantsStatus) {
      const status: TicketStatus = oneOf(body.status, STATUSES, 'status');
      const allowed = allowedTransitions(user.role, ticket.status, ticket.creatorId === user.id);
      if (!allowed.includes(status)) {
        throw new HttpError(403, 'Этот переход статуса вам недоступен');
      }
      data.status = status;
      history.push({
        action: `Статус изменён: ${STATUS_LABELS[ticket.status]} → ${STATUS_LABELS[status]}`,
        userId: user.id,
      });
      // Сотрудник берёт заявку в работу — становится исполнителем, если его ещё нет.
      if (status === 'IN_PROGRESS' && nextAssignee === null && isStaff(user.role)) {
        nextAssignee = user.id;
        history.push({ action: `Назначен исполнитель: ${user.fullName}`, userId: user.id });
      }
    }

    data.assignedToId = nextAssignee;
    if (history.length > 0) data.history = { create: history };

    await prisma.ticket.update({ where: { id: ticketId }, data });
    res.json(await loadTicketDetail(ticketId, user));
  }),
);

/**
 * @swagger
 * /api/tickets/{id}/comments:
 *   post:
 *     summary: Добавить комментарий
 *     tags: [Tickets]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               text: { type: string, example: Заменили кабель }
 *     responses:
 *       201: { description: Комментарий добавлен }
 */
router.post(
  '/:id/comments',
  protect,
  asyncHandler<AuthRequest>(async (req, res) => {
    const user = req.user!;
    const ticketId = parseId(req.params.id);
    const text = requireString(req.body?.text, 'комментарий', 1, 2000);

    const ticket = await prisma.ticket.findUnique({ where: { id: ticketId } });
    if (!ticket) throw new HttpError(404, 'Заявка не найдена');
    assertAccess(user, ticket);
    if (ticket.status === 'CLOSED') throw new HttpError(400, 'Заявка закрыта, комментарии отключены');

    const comment = await prisma.comment.create({
      data: { text, ticketId, authorId: user.id },
      include: { author: { select: { fullName: true, role: true } } },
    });
    res.status(201).json(comment);
  }),
);

/**
 * @swagger
 * /api/tickets/{id}/attachments:
 *   post:
 *     summary: Прикрепить файл (JPG, PNG, PDF до 5 МБ, не больше 5 на заявку)
 *     tags: [Tickets]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               file: { type: string, format: binary }
 *     responses:
 *       201: { description: Файл загружен }
 */
router.post(
  '/:id/attachments',
  protect,
  // Права проверяем ДО загрузки, чтобы чужие запросы не писали файлы на диск.
  asyncHandler<AuthRequest>(async (req, res, next) => {
    const user = req.user!;
    const ticketId = parseId(req.params.id);
    const ticket = await prisma.ticket.findUnique({
      where: { id: ticketId },
      include: { _count: { select: { attachments: true } } },
    });
    if (!ticket) throw new HttpError(404, 'Заявка не найдена');
    assertAccess(user, ticket);
    if (ticket.status === 'CLOSED') throw new HttpError(400, 'Заявка закрыта, файлы добавлять нельзя');
    if (ticket._count.attachments >= MAX_ATTACHMENTS) {
      throw new HttpError(400, `К заявке можно прикрепить не больше ${MAX_ATTACHMENTS} файлов`);
    }
    next();
  }),
  uploadSingle,
  asyncHandler<AuthRequest>(async (req, res) => {
    const file = req.file;
    if (!file) throw new HttpError(400, 'Файл не загружен');

    try {
      const detected = await detectMime(file.path);
      if (detected !== file.mimetype) {
        throw new HttpError(400, 'Содержимое файла не соответствует его типу (разрешены JPG, PNG, PDF)');
      }
      // multer отдаёт имя в latin1 — возвращаем нормальный UTF-8.
      const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 200);
      const attachment = await prisma.attachment.create({
        data: { fileUrl: `/uploads/${file.filename}`, fileName: originalName, ticketId: parseId(req.params.id) },
      });
      await prisma.ticketHistory.create({
        data: { ticketId: attachment.ticketId, userId: req.user!.id, action: `Добавлен файл: ${originalName}` },
      });
      res.status(201).json(attachment);
    } catch (error) {
      removeFileQuietly(file.path);
      throw error;
    }
  }),
);

export default router;

