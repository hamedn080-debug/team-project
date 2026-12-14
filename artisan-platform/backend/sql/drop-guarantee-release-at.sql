-- حذف عمود الضمان القديم guaranteeReleaseAt من ServiceRequest (لم يعد الكود يقرأه أو يكتب فيه).
-- شغّلو في Supabase SQL Editor بعد ما ينتشر الكود الجديد في Render. الحذف لا رجعة فيه.
ALTER TABLE "ServiceRequest" DROP COLUMN IF EXISTS "guaranteeReleaseAt";
