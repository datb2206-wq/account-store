'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
  }
}

// Meta Pixel: web chuyển trang không tải lại (Next.js) -> gửi PageView mỗi lần đổi trang.
// Lần đầu đã được đoạn mã gốc (fbq('track','PageView')) gửi, nên bỏ qua để không đếm trùng.
export function FbPixelPageView() {
  const pathname = usePathname();
  const search = useSearchParams();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.fbq?.('track', 'PageView');
  }, [pathname, search]);
  return null;
}
