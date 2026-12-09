-- حذف تأكيد Gmail من قاعدة البيانات. شغّلو في Supabase SQL Editor بعد ما ينتشر الكود الجديد في Render.
DROP TABLE IF EXISTS "EmailVerificationCode";
DROP INDEX IF EXISTS "User_email_key";
ALTER TABLE "User" DROP COLUMN IF EXISTS "email";
ALTER TABLE "User" DROP COLUMN IF EXISTS "emailVerifiedAt";
