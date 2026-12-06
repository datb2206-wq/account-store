import { NextResponse, type NextRequest } from 'next/server';

export function jsonError(status: number, error: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ error, ...extra }, { status });
}

export function tooManyRequests(retryAfter: number) {
  return NextResponse.json(
    { error: `Too many attempts. Try again in ${Math.ceil(retryAfter / 60)} minute(s).` },
    { status: 429, headers: { 'Retry-After': String(retryAfter) } },
  );
}

export async function readJson(req: NextRequest): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

// Chống CSRF lớp 2 (lớp 1 là cookie SameSite=Lax): request ghi dữ liệu phải đến từ chính site này
export function isSameOrigin(req: NextRequest) {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.get('host');
  } catch {
    return false;
  }
}

// IP thật của khách. Web chạy sau Cloudflare: CF-Connecting-IP do Cloudflare GHI ĐÈ ở mọi request đi qua nó,
// khách không tự đặt được. KHÔNG dùng X-Forwarded-For đầu tiên: khách tự thêm header này (VD 7.7.7.7) để giả IP,
// né chặn IP / giới hạn đăng nhập. Không có CF-Connecting-IP (chạy thử trên máy, không qua Cloudflare) -> X-Real-IP của nginx.
const IP_RE = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-fA-F:]{2,39})$/;
const validIp = (v: string | null | undefined) => {
  const s = v?.trim() ?? '';
  return IP_RE.test(s) ? s.toLowerCase() : '';
};

export function getClientIp(req: { headers: Headers }) {
  const h = req.headers;
  return validIp(h.get('cf-connecting-ip')) || validIp(h.get('x-real-ip')) || validIp(h.get('x-forwarded-for')?.split(',').at(-1)) || 'unknown';
}

// URL tuyệt đối theo tên miền khách đang mở. Trên VPS (Next standalone sau nginx) req.url là http://0.0.0.0:3000,
// nên redirect phải lấy host / proto từ header nginx chuyển tới.
export function publicUrl(req: Request, path: string) {
  const h = req.headers;
  const host = h.get('host') ?? h.get('x-forwarded-host');
  const proto = h.get('x-forwarded-proto') ?? (process.env.NODE_ENV === 'production' ? 'https' : 'http');
  return new URL(path, host ? `${proto}://${host}` : req.url);
}

// Trang 404 y hệt link không tồn tại (lấy HTML trang not-found của chính web, nhớ 10 phút).
// Dùng cho link admin bí mật sai: người ngoài không phân biệt được với link lạ bất kỳ.
let notFoundHtml: { html: string; at: number } | null = null;
export async function notFoundResponse() {
  if (!notFoundHtml || Date.now() - notFoundHtml.at > 600_000) {
    let html = '<!doctype html><title>404</title><h1>404</h1>';
    try {
      const r = await fetch(`http://127.0.0.1:${process.env.PORT ?? 3000}/__not-found`, { cache: 'no-store', signal: AbortSignal.timeout(5_000) });
      if (r.status === 404) html = await r.text();
    } catch {}
    notFoundHtml = { html, at: Date.now() };
  }
  return new Response(notFoundHtml.html, { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}
