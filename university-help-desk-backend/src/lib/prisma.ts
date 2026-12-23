import { PrismaClient } from '@prisma/client';

// Один экземпляр клиента на всё приложение (иначе каждая роутa открывает свой пул соединений).
export const prisma = new PrismaClient();
