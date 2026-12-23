import type { Request, RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import type { Role } from '@prisma/client';
import { JWT_SECRET } from '../lib/config';
import { asyncHandler, HttpError } from '../lib/http';
import { prisma } from '../lib/prisma';

export interface AuthRequest extends Request {
  user?: { id: number; role: Role; fullName: string };
}

/**
 * Проверяет JWT и подгружает актуального пользователя из БД:
 * смена роли и удаление пользователя действуют сразу, а не после истечения токена.
 */
export const protect: RequestHandler = asyncHandler<AuthRequest>(async (req, _res, next) => {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) throw new HttpError(401, 'Нет доступа, токен отсутствует');

  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload;
  } catch {
    throw new HttpError(401, 'Неверный или просроченный токен');
  }

  const id = Number(payload.id);
  const user = Number.isInteger(id)
    ? await prisma.user.findUnique({ where: { id }, select: { id: true, role: true, fullName: true } })
    : null;
  if (!user) throw new HttpError(401, 'Пользователь не найден');

  req.user = user;
  next();
});

export const restrictTo = (...roles: Role[]): RequestHandler => {
  return (req: AuthRequest, _res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(new HttpError(403, 'У вас нет прав для этого действия'));
    }
    next();
  };
};
