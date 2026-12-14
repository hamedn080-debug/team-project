import { randomUUID } from 'crypto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

// اسم حاوية التخزين في Supabase Storage (قابل للتغيير عبر المتغيّرات البيئية).
// نقرؤه وقت الاستخدام لأن متغيّرات البيئة تُحمَّل بعد استيراد الوحدات.
// نقرأ المتغير حتى لو اسمه فيه مسافة زائدة (مثلاً اتلصق غلط في Render).
function env(name: string): string | undefined {
  const key = Object.keys(process.env).find((k) => k.trim() === name);
  return key ? process.env[key]?.trim() || undefined : undefined;
}

// الأسماء الافتراضية مطابقة للحاويات الموجودة في مشروع Supabase.
function videoBucket(): string {
  return env('SUPABASE_VIDEO_BUCKET') || 'portfolio-videos';
}

let client: SupabaseClient | null = null;

// ننشئ عميل Supabase عند أول استخدام فقط، برسالة واضحة إن كانت الإعدادات ناقصة.
function getClient(): SupabaseClient {
  if (client) return client;
  const url = env('SUPABASE_URL');
  const key = env('SUPABASE_SERVICE_ROLE_KEY') || env('SUPABASE_KEY');
  if (!url || !key) {
    throw new Error('إعدادات Supabase Storage ناقصة: عيّن SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY في ملف .env');
  }
  client = createClient(url, key, { auth: { persistSession: false } });
  return client;
}

// صور المعرض في حاوية portfolio-photos افتراضياً، أو حاوية أخرى عبر SUPABASE_PHOTO_BUCKET.
function photoBucket(): string {
  return env('SUPABASE_PHOTO_BUCKET') || 'portfolio-photos';
}

const PHOTO_EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

// يرفع صورة المعرض إلى Supabase Storage ويعيد مسارها.
export async function uploadPhotoObject(buffer: Buffer, mimeType: string, artisanId: string): Promise<string> {
  const ext = PHOTO_EXT_BY_MIME[mimeType] || 'jpg';
  const objectPath = `photos/${artisanId}/${randomUUID()}.${ext}`;
  const { error } = await getClient()
    .storage.from(photoBucket())
    .upload(objectPath, buffer, { contentType: mimeType, upsert: false });
  if (error) throw new Error(error.message);
  return objectPath;
}

// صور المشكلة في نفس حاوية الصور، تحت مجلد requests/<رقم الطلب>/
export async function uploadRequestPhotoObject(buffer: Buffer, mimeType: string, requestId: string): Promise<string> {
  const ext = PHOTO_EXT_BY_MIME[mimeType] || 'jpg';
  const objectPath = `requests/${requestId}/${randomUUID()}.${ext}`;
  const { error } = await getClient()
    .storage.from(photoBucket())
    .upload(objectPath, buffer, { contentType: mimeType, upsert: false });
  if (error) throw new Error(error.message);
  return objectPath;
}

export async function removePhotoObject(objectPath: string): Promise<void> {
  if (!objectPath) return;
  try {
    await getClient().storage.from(photoBucket()).remove([objectPath]);
  } catch {
    /* نتجاهل أخطاء الحذف */
  }
}

export async function createSignedPhotoUrl(objectPath: string, expiresInSeconds = 3600): Promise<string> {
  const { data, error } = await getClient()
    .storage.from(photoBucket())
    .createSignedUrl(objectPath, expiresInSeconds);
  if (error || !data) throw new Error(error?.message || 'تعذر إنشاء رابط الصورة');
  return data.signedUrl;
}

const EXT_BY_MIME: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
};

// يرفع ملف الفيديو إلى Supabase Storage ويعيد مسار الكائن داخلها (يُحفظ في قاعدة البيانات).
export async function uploadVideoObject(buffer: Buffer, mimeType: string, artisanId: string): Promise<string> {
  const ext = EXT_BY_MIME[mimeType] || 'mp4';
  const objectPath = `${artisanId}/${randomUUID()}.${ext}`;
  const { error } = await getClient()
    .storage.from(videoBucket())
    .upload(objectPath, buffer, { contentType: mimeType, upsert: false });
  // نكتب اسم الحاوية في الخطأ عشان نعرف لو الإعداد غلط
  if (error) throw new Error(`${error.message} (bucket: ${JSON.stringify(videoBucket())})`);
  return objectPath;
}

// يحذف كائن الفيديو من Supabase Storage (يتجاهل الخطأ إن كان غير موجود مسبقاً).
export async function removeVideoObject(objectPath: string): Promise<void> {
  if (!objectPath) return;
  try {
    await getClient().storage.from(videoBucket()).remove([objectPath]);
  } catch {
    /* نتجاهل أخطاء الحذف حتى لا يمنع حذف السجل من قاعدة البيانات */
  }
}

// يعيد رابطاً موقّعاً مؤقتاً لعرض الفيديو من Supabase Storage (يعمل مع الحاويات الخاصة والعامة).
export async function createSignedVideoUrl(objectPath: string, expiresInSeconds = 3600): Promise<string> {
  const { data, error } = await getClient()
    .storage.from(videoBucket())
    .createSignedUrl(objectPath, expiresInSeconds);
  if (error || !data) throw new Error(error?.message || 'تعذر إنشاء رابط الفيديو');
  return data.signedUrl;
}
