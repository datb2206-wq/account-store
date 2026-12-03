'use client';

import { useEffect } from 'react';
import { fbTrack } from '@/lib/fb-pixel';

/** Dùng trong trang server: gửi 1 sự kiện Pixel mỗi lần nội dung (eventKey) đổi, VD khách mở danh mục / tìm kiếm. */
export function FbEvent({ eventKey, event, params }: { eventKey: string; event: string; params?: Record<string, unknown> }) {
  useEffect(() => {
    // Chờ đoạn mã Pixel gốc nạp xong (afterInteractive) rồi mới gửi
    const timer = setTimeout(() => fbTrack(event, params), 500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventKey, event]);
  return null;
}
