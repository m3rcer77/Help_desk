import dotenv from 'dotenv';

dotenv.config();

export const NODE_ENV = process.env.NODE_ENV || 'development';
export const PORT = Number(process.env.PORT) || 5000;
export const JWT_SECRET = process.env.JWT_SECRET || '';
export const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '1d';
export const CORS_ORIGINS = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
export const ENABLE_SWAGGER = process.env.ENABLE_SWAGGER !== 'false';

/** Останавливает запуск, если конфигурация небезопасна. */
export function assertConfig(): void {
  if (!JWT_SECRET || JWT_SECRET.length < 16) {
    throw new Error('JWT_SECRET не задан или слишком короткий (нужно минимум 16 символов).');
  }
  if (NODE_ENV === 'production' && /change_me|super_secret/i.test(JWT_SECRET)) {
    throw new Error('JWT_SECRET содержит значение по умолчанию. Сгенерируйте новый секрет (./setup.sh).');
  }
}
