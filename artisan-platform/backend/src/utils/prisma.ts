import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

// 1. إنشاء Pool للاتصال بقاعدة البيانات
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// 2. إنشاء Adapter لـ Prisma 7
const adapter = new PrismaPg(pool);

// 3. تصدير Prisma Client
export const prisma = new PrismaClient({ adapter });