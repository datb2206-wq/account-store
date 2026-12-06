import { NextResponse, type NextRequest } from 'next/server';
import { ACCESS_COOKIE, verifyAccessToken } from '@/lib/jwt';

// Trang admin "không tồn tại" với người ngoài: trả 404 thay vì chuyển sang trang đăng nhập (lộ đường dẫn admin)
const GATE_COOKIE = 'az_ag'; // cookie cổng admin (lib/admin-gate.ts), có khi mở đúng link đăng nhập bí mật
const notFound = (req: NextRequest) => NextResponse.rewrite(new URL('/__not-found', req.url), { status: 404 });

// Middleware chạy ở Edge: chỉ kiểm tra chữ ký JWT (nhanh, không đụng DB).
// Kiểm tra quyền "thật" (status, role mới nhất) nằm ở requireUser/requireStaff trong layout.
export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const token = req.cookies.get(ACCESS_COOKIE)?.value;
  const session = token ? await verifyAccessToken(token) : null;

  if (pathname === '/login' || pathname === '/register') {
    if (!session) return NextResponse.next();
    return NextResponse.redirect(new URL(session.role === 'USER' ? '/' : '/admin', req.url));
  }

  // /admin khi chưa đăng nhập: chỉ người đã mở link admin bí mật (có cookie cổng) mới được đưa sang đăng nhập / làm mới phiên
  if (pathname.startsWith('/admin') && !session && !req.cookies.get(GATE_COOKIE)?.value) return notFound(req);

  if (!session) {
    // Access token hết hạn/không có -> thử refresh, thất bại thì route refresh tự đẩy về /login
    const refreshUrl = new URL('/api/auth/refresh', req.url);
    refreshUrl.searchParams.set('next', pathname + search);
    return NextResponse.redirect(refreshUrl);
  }

  if (pathname.startsWith('/admin') && session.role === 'USER') return notFound(req);
  if (pathname.startsWith('/admin')) {
    // requireStaff() đọc header này để kiểm tra quyền theo trang đang mở (lib/permissions.ts)
    const headers = new Headers(req.headers);
    headers.set('x-pathname', pathname);
    return NextResponse.next({ request: { headers } });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/dashboard/:path*', '/admin/:path*', '/login', '/register'],
};
