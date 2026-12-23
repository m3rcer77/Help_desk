import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import type { RequestHandler } from 'express';
import { HttpError } from '../lib/http';

export const UPLOAD_DIR = path.join(process.cwd(), 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const MAX_FILE_SIZE = 5 * 1024 * 1024;

// Расширение определяется по проверенному типу, а не по имени от клиента.
export const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'application/pdf': '.pdf',
};
export const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.pdf': 'application/pdf',
};

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    cb(null, crypto.randomBytes(16).toString('hex') + EXT_BY_MIME[file.mimetype]);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (EXT_BY_MIME[file.mimetype]) return cb(null, true);
    cb(new HttpError(400, 'Неподдерживаемый формат файла. Разрешены только JPG, PNG, PDF'));
  },
});

export const uploadSingle: RequestHandler = (req, res, next) => {
  upload.single('file')(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return next(new HttpError(413, 'Файл больше 5 МБ'));
      return next(new HttpError(400, 'Ошибка загрузки файла'));
    }
    next(err);
  });
};

/** Проверяет сигнатуру файла: mimetype от клиента легко подделать. */
export async function detectMime(filePath: string): Promise<string | null> {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(8);
    await handle.read(buf, 0, 8, 0);
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
    if (buf.slice(0, 4).toString('latin1') === '%PDF') return 'application/pdf';
    return null;
  } finally {
    await handle.close();
  }
}

export function removeFileQuietly(filePath: string | undefined): void {
  if (!filePath) return;
  fs.promises.unlink(filePath).catch(() => undefined);
}
