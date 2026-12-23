import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express';

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Express 4 не ловит ошибки async-обработчиков — пробрасываем их в error-middleware вручную. */
export function asyncHandler<T extends Request = Request>(
  fn: (req: T, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    fn(req as T, res, next).catch(next);
  };
}

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: 'Маршрут не найден' });
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Некорректный JSON в теле запроса' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Слишком большой запрос' });
  }
  if (err?.code === 'P2002') {
    return res.status(409).json({ error: 'Запись с такими данными уже существует' });
  }
  if (err?.code === 'P2003') {
    return res.status(400).json({ error: 'Связанная запись не найдена' });
  }
  if (err?.code === 'P2025') {
    return res.status(404).json({ error: 'Запись не найдена' });
  }
  console.error('UNHANDLED ERROR:', err);
  return res.status(500).json({ error: 'Внутренняя ошибка сервера' });
};

export function parseId(value: unknown, label = 'id'): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0 || n > 2147483647) {
    throw new HttpError(400, `Некорректный ${label}`);
  }
  return n;
}
