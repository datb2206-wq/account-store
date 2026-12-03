// Gửi sự kiện Meta Pixel từ trình duyệt. Không có Pixel (admin chưa nhập ID) thì window.fbq không tồn tại -> bỏ qua.
// Mỗi sự kiện kèm eventID (mã đơn / mã giao dịch): Meta tự gộp nếu cùng sự kiện bị gửi 2 lần.

type Fbq = (...args: unknown[]) => void;

function fbq(): Fbq | undefined {
  return typeof window === 'undefined' ? undefined : (window as unknown as { fbq?: Fbq }).fbq;
}

export function fbTrack(event: string, params: Record<string, unknown> = {}, eventID?: string, custom = false) {
  try {
    fbq()?.(custom ? 'trackCustom' : 'track', event, params, eventID ? { eventID } : undefined);
  } catch {
    // Pixel lỗi không được làm hỏng trang
  }
}

/** Chỉ gửi 1 lần cho mỗi key trên trình duyệt này (VD trang nạp tiền tự tải lại nhiều lần). */
export function fbTrackOnce(key: string, event: string, params: Record<string, unknown> = {}, custom = false) {
  if (!fbq()) return;
  const storeKey = `fbq:${event}:${key}`;
  try {
    if (localStorage.getItem(storeKey)) return;
    localStorage.setItem(storeKey, '1');
  } catch {
    // Không có localStorage (chế độ ẩn danh...) vẫn gửi; eventID giúp Meta gộp trùng
  }
  fbTrack(event, params, key, custom);
}
