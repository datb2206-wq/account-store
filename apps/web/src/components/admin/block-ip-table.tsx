'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiRequest } from '@/lib/client-api';
import { ActionButton } from './quick-form';

export type BlockRow = { id: string; ip: string; attempts: number; reason: string; createdAt: string; expiresAt: string | null; auto: boolean };

const vn = (iso: string) => new Date(iso).toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 19);

// Bảng IP bị chặn có ô tích chọn để gỡ chặn nhiều IP một lần
export function BlockIpTable({ rows }: { rows: BlockRow[] }) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState(false);
  const now = Date.now();
  const all = rows.length > 0 && picked.size === rows.length;
  const toggle = (id: string) => setPicked((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });

  async function removePicked() {
    if (!picked.size || !confirm(`Gỡ chặn ${picked.size} IP đã chọn?`)) return;
    setPending(true);
    const res = await apiRequest('/api/admin/blocked-ips', 'DELETE', { ids: [...picked] });
    setPending(false);
    if (!res.ok) return alert(res.data.error ?? 'Không gỡ được');
    setPicked(new Set());
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th className="w-8"><input type="checkbox" checked={all} onChange={() => setPicked(all ? new Set() : new Set(rows.map((r) => r.id)))} /></th>
              <th>Địa chỉ IP</th><th>Số lần</th><th>Trạng thái</th><th>Lý do</th><th>Chặn lúc</th><th>Hết hạn</th><th />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={8} className="py-10 text-center text-zinc-400">Không có IP nào</td></tr>}
            {rows.map((r) => {
              const active = !r.expiresAt || new Date(r.expiresAt).getTime() > now;
              return (
                <tr key={r.id} className="odd:bg-zinc-50/60">
                  <td><input type="checkbox" checked={picked.has(r.id)} onChange={() => toggle(r.id)} /></td>
                  <td className="font-mono"><Link href={`/admin/activity?ip=${encodeURIComponent(r.ip)}`} className="hover:text-indigo-600" title="Xem nhật ký của IP này">{r.ip}</Link></td>
                  <td><span className="rounded bg-sky-500 px-1.5 py-0.5 text-xs font-semibold text-white">{r.attempts}</span></td>
                  <td>
                    <span className={`rounded px-2 py-0.5 text-xs font-semibold ${active ? 'bg-red-500 text-white' : 'bg-zinc-100 text-zinc-500'}`}>{active ? (r.expiresAt ? 'Đang khoá' : 'Vĩnh viễn') : 'Đã hết hạn'}</span>
                    {r.auto && <span className="ml-1 text-[11px] text-zinc-400">tự động</span>}
                  </td>
                  <td className="max-w-sm text-sm">{r.reason}</td>
                  <td className="text-xs whitespace-nowrap text-zinc-500">{vn(r.createdAt)}</td>
                  <td className="text-xs whitespace-nowrap text-zinc-500">{r.expiresAt ? vn(r.expiresAt) : 'Vĩnh viễn'}</td>
                  <td className="text-right"><ActionButton url={`/api/admin/blocked-ips/${r.id}`} confirmText={`Gỡ chặn ${r.ip}?`} label="Gỡ chặn" /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <button type="button" disabled={!picked.size || pending} onClick={removePicked} className="rounded-md border border-red-400 px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-40">
        🗑 Gỡ chặn IP đã chọn{picked.size ? ` (${picked.size})` : ''}
      </button>
    </div>
  );
}
