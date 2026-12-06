'use client';

// Nút In / Lưu PDF (dùng hộp thoại in của trình duyệt, chọn "Lưu dưới dạng PDF")
export function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className="btn-primary bg-violet-600 hover:bg-violet-700">
      🖨 In / Lưu PDF
    </button>
  );
}
