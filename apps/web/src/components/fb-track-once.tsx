'use client';

import { useEffect } from 'react';
import { fbTrackOnce } from '@/lib/fb-pixel';

/** Dùng trong trang server: hiện ra là gửi sự kiện Pixel (1 lần cho mỗi eventKey). */
export function FbTrackOnce({ eventKey, event, params, custom }: { eventKey: string; event: string; params?: Record<string, unknown>; custom?: boolean }) {
  useEffect(() => {
    fbTrackOnce(eventKey, event, params, custom);
    // Chỉ cần chạy theo eventKey; params cố định cho mỗi giao dịch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventKey, event]);
  return null;
}
