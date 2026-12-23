import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { asyncHandler, HttpError, parseId } from '../lib/http';
import { prisma } from '../lib/prisma';
import { AuthRequest, protect } from '../middleware/authMiddleware';
import { MIME_BY_EXT, UPLOAD_DIR } from '../middleware/uploadMiddleware';

const router = Router();

/**
 * @swagger
 * /api/attachments/{id}/download:
 *   get:
 *     summary: Скачать вложение (только участникам заявки)
 *     tags: [Tickets]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *     responses:
 *       200: { description: Файл }
 *       404: { description: Файл не найден }
 */
router.get(
  '/:id/download',
  protect,
  asyncHandler<AuthRequest>(async (req, res) => {
    const user = req.user!;
    const attachment = await prisma.attachment.findUnique({
      where: { id: parseId(req.params.id) },
      include: { ticket: { select: { creatorId: true } } },
    });
    if (!attachment) throw new HttpError(404, 'Файл не найден');
    if (user.role === 'STUDENT' && attachment.ticket.creatorId !== user.id) {
      throw new HttpError(404, 'Файл не найден');
    }

    // basename защищает от выхода за пределы папки uploads.
    const filePath = path.join(UPLOAD_DIR, path.basename(attachment.fileUrl));
    const mime = MIME_BY_EXT[path.extname(filePath).toLowerCase()];
    if (!mime || !fs.existsSync(filePath)) throw new HttpError(404, 'Файл не найден');

    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(attachment.fileName)}`);
    res.sendFile(filePath);
  }),
);

export default router;
