import { readBlogImage } from '@/lib/uploads';

type Ctx = { params: Promise<{ file: string }> };

// Ảnh blog công khai. Tên file là UUID ngẫu nhiên, không bao giờ đổi nội dung -> cache 1 năm.
export async function GET(_req: Request, { params }: Ctx) {
  const img = await readBlogImage((await params).file);
  if (!img) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(img.data), {
    headers: {
      'Content-Type': img.type,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
    },
  });
}
