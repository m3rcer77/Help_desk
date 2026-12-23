import { HttpError } from './http';

export function requireString(value: unknown, label: string, min: number, max: number): string {
  if (typeof value !== 'string') throw new HttpError(400, `Поле «${label}» обязательно`);
  const v = value.trim();
  if (v.length < min) throw new HttpError(400, `Поле «${label}» слишком короткое (минимум ${min} симв.)`);
  if (v.length > max) throw new HttpError(400, `Поле «${label}» слишком длинное (максимум ${max} симв.)`);
  return v;
}

export function optionalString(value: unknown, label: string, max: number): string | null {
  if (value === undefined || value === null || value === '') return null;
  return requireString(value, label, 1, max);
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new HttpError(400, `Недопустимое значение поля «${label}»`);
  }
  return value as T;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function requireEmail(value: unknown): string {
  const email = requireString(value, 'email', 3, 254).toLowerCase();
  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Некорректный email');
  return email;
}

export function requirePassword(value: unknown): string {
  if (typeof value !== 'string') throw new HttpError(400, 'Поле «пароль» обязательно');
  if (value.length < 8) throw new HttpError(400, 'Пароль должен быть не короче 8 символов');
  if (value.length > 72) throw new HttpError(400, 'Пароль должен быть не длиннее 72 символов');
  return value;
}
