import type { Role, TicketStatus } from '@prisma/client';

export const STATUS_LABELS: Record<TicketStatus, string> = {
  NEW: 'Новая',
  IN_PROGRESS: 'В работе',
  RESOLVED: 'Решена',
  CLOSED: 'Закрыта',
};

/**
 * Жизненный цикл заявки: Новая → В работе → Решена → Закрыта.
 * Единственный источник правды: фронтенд получает allowedTransitions с сервера.
 */
export function allowedTransitions(role: Role, status: TicketStatus, isOwner: boolean): TicketStatus[] {
  const result = new Set<TicketStatus>();

  if (role === 'STAFF' || role === 'ADMIN') {
    if (status === 'NEW') result.add('IN_PROGRESS');
    if (status === 'IN_PROGRESS') result.add('RESOLVED');
    if (status === 'RESOLVED') result.add('IN_PROGRESS');
  }
  if (role === 'ADMIN' && status === 'RESOLVED') {
    result.add('CLOSED');
  }
  // Студент подтверждает решение или возвращает заявку в работу — только свою.
  if (role === 'STUDENT' && isOwner && status === 'RESOLVED') {
    result.add('CLOSED');
    result.add('IN_PROGRESS');
  }
  return Array.from(result);
}
