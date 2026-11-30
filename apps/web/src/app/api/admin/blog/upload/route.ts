import { NextResponse } from 'next/server';
import { adminRoute, badRequest } from '@/lib/admin-route';
import { getSiteUrl } from '@/lib/site';
import { saveBlogImage, UploadError } from '@/lib/uploads';

// Admin > Blog: tải ảnh lên (ảnh bìa hoặc ảnh chèn trong bài) -> trả về link https công khai
export const POST = adminRoute(async (req) => {
  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) throw badRequest('Chưa chọn ảnh');
  try {
    const name = await saveBlogImage(file);
    return NextResponse.json({ url: `${await getSiteUrl()}/media/blog/${name}` }, { status: 201 });
  } catch (err) {
    if (err instanceof UploadError) throw badRequest(err.message);
    throw err;
  }
});
