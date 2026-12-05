'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Image from 'next/image';
import QRCode from 'qrcode';
import { QrCode, Download, Maximize2, X, Loader2 } from 'lucide-react';

interface InviteQrCodeCardProps {
  inviteLink: string;
  role: 'EDITOR' | 'VIEWER';
  expiresAt?: string | null;
  projectTitle?: string | null;
}

interface QrRenderState {
  link: string;
  dataUrl: string;
  error: string;
}

function formatExpiryDate(expiresAt?: string | null): string {
  if (!expiresAt) return '7 天內有效';
  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) return '7 天內有效';
  return `有效期限至 ${date.toLocaleDateString('zh-TW', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })}`;
}

function getRoleMeta(role: 'EDITOR' | 'VIEWER') {
  if (role === 'EDITOR') {
    return {
      label: '協作寫手',
      display: '✍️ 協作寫手',
      badgeClass: 'bg-blue-100 text-blue-700 border-blue-200',
    };
  }
  return {
    label: '檢視者',
    display: '👀 檢視者',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  };
}

function sanitizeFileSegment(value: string): string {
  return value
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 32);
}

export default function InviteQrCodeCard({
  inviteLink,
  role,
  expiresAt,
  projectTitle,
}: InviteQrCodeCardProps) {
  const [qrState, setQrState] = useState<QrRenderState | null>(null);
  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const [isDownloading, setIsDownloading] = useState<boolean>(false);

  const isCurrentLink = qrState?.link === inviteLink;
  const qrDataUrl = isCurrentLink ? qrState.dataUrl : '';
  const qrError = isCurrentLink ? qrState.error : '';
  const isLoading = !isCurrentLink;

  const roleMeta = getRoleMeta(role);
  const expiryText = formatExpiryDate(expiresAt);

  useEffect(() => {
    let cancelled = false;

    QRCode.toDataURL(inviteLink, {
      width: 512,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (!cancelled) {
          setQrState({ link: inviteLink, dataUrl: url, error: '' });
        }
      })
      .catch((err) => {
        console.error('QR Code 生成失敗:', err);
        if (!cancelled) {
          setQrState({
            link: inviteLink,
            dataUrl: '',
            error: '無法產生 QR Code，請改用上方邀請連結。',
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [inviteLink]);

  useEffect(() => {
    if (!isExpanded) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsExpanded(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isExpanded]);

  const handleDownload = useCallback(async () => {
    if (!qrDataUrl || isDownloading) return;
    setIsDownloading(true);

    const safeTitle = projectTitle ? sanitizeFileSegment(projectTitle) : '';
    const fileName = safeTitle
      ? `invite-qrcode-${safeTitle}-${role.toLowerCase()}.png`
      : `invite-qrcode-${role.toLowerCase()}.png`;

    const triggerDownload = (href: string) => {
      const link = document.createElement('a');
      link.href = href;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    };

    try {
      const qrImage = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new window.Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = qrDataUrl;
      });

      const canvas = document.createElement('canvas');
      const width = 640;
      const height = 820;
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');

      if (!ctx) {
        triggerDownload(qrDataUrl);
        return;
      }

      // 純白背景卡片
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);

      // 頂部品牌條
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, width, 112);

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.font = 'bold 28px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
      ctx.fillText("Writer's Haven 專案邀請", width / 2, 66);

      // 專案標題與權限
      let currentY = 166;
      if (projectTitle) {
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 26px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
        const displayTitle =
          projectTitle.length > 18 ? `《${projectTitle.slice(0, 18)}…》` : `《${projectTitle}》`;
        ctx.fillText(displayTitle, width / 2, currentY);
        currentY += 42;
      }

      ctx.fillStyle = '#4f46e5';
      ctx.font = 'bold 20px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
      ctx.fillText(`邀請身分：${roleMeta.label}`, width / 2, currentY);

      // QR Code 外框與本體
      const qrSize = 400;
      const qrX = (width - qrSize) / 2;
      const qrY = projectTitle ? 242 : 218;

      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 2;
      ctx.strokeRect(qrX - 16, qrY - 16, qrSize + 32, qrSize + 32);
      ctx.drawImage(qrImage, qrX, qrY, qrSize, qrSize);

      // 底部說明文字
      ctx.fillStyle = '#334155';
      ctx.font = '600 20px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
      ctx.fillText('請使用手機相機掃描 QR Code 加入協作', width / 2, qrY + qrSize + 64);

      ctx.fillStyle = '#64748b';
      ctx.font = '16px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
      ctx.fillText(expiryText, width / 2, qrY + qrSize + 98);

      triggerDownload(canvas.toDataURL('image/png'));
    } catch (err) {
      console.error('匯出 QR Code 圖片失敗，改用原始圖片下載:', err);
      triggerDownload(qrDataUrl);
    } finally {
      setIsDownloading(false);
    }
  }, [qrDataUrl, isDownloading, projectTitle, role, roleMeta.label, expiryText]);

  return (
    <>
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
            <QrCode size={15} className="text-indigo-600 shrink-0" />
            <span>掃描 QR Code 邀請成員</span>
          </div>
          <span
            className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${roleMeta.badgeClass}`}
          >
            {roleMeta.display}
          </span>
        </div>

        <div className="flex flex-col items-center">
          <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-xs flex items-center justify-center w-48 h-48">
            {isLoading ? (
              <Loader2 className="h-7 w-7 animate-spin text-indigo-500" />
            ) : qrError ? (
              <p className="text-xs text-red-500 text-center px-2">{qrError}</p>
            ) : (
              <Image
                src={qrDataUrl}
                alt="專案成員邀請 QR Code"
                width={192}
                height={192}
                unoptimized
                className="w-full h-full object-contain select-none"
              />
            )}
          </div>

          <p className="text-xs text-slate-500 mt-2.5 text-center">
            多位成員皆可掃描加入（{expiryText}，可重複使用）
          </p>

          {qrDataUrl && !qrError && (
            <div className="grid grid-cols-2 gap-2 w-full mt-3">
              <button
                type="button"
                onClick={handleDownload}
                disabled={isDownloading}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Download size={14} />
                {isDownloading ? '匯出中...' : '下載圖片'}
              </button>
              <button
                type="button"
                onClick={() => setIsExpanded(true)}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-100 transition-colors cursor-pointer"
              >
                <Maximize2 size={14} />
                放大掃描
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 放大顯示 QR Code 彈窗（方便面對面掃描） */}
      {isExpanded && qrDataUrl && (
        <div
          className="fixed inset-0 z-80 flex items-center justify-center bg-slate-900/70 backdrop-blur-xs p-4 animate-in fade-in duration-150"
          onClick={() => setIsExpanded(false)}
          role="dialog"
          aria-modal="true"
          aria-label="放大檢視邀請 QR Code"
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl text-center relative animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setIsExpanded(false)}
              aria-label="關閉放大視窗"
              className="absolute right-3 top-3 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors cursor-pointer"
            >
              <X size={20} />
            </button>

            <div className="flex items-center justify-center gap-1.5 text-sm font-bold text-slate-800 mb-1">
              <QrCode size={18} className="text-indigo-600" />
              <span>掃描加入專案</span>
            </div>

            {projectTitle && (
              <p className="text-base font-black text-slate-900 truncate px-6 mb-2">
                《{projectTitle}》
              </p>
            )}

            <div className="inline-flex items-center gap-1.5 mb-4">
              <span className="text-xs text-slate-500">賦予身分：</span>
              <span
                className={`px-2 py-0.5 rounded-md text-xs font-bold border ${roleMeta.badgeClass}`}
              >
                {roleMeta.display}
              </span>
            </div>

            <div className="mx-auto bg-white p-4 rounded-2xl border-2 border-slate-100 shadow-inner w-64 h-64 sm:w-72 sm:h-72 flex items-center justify-center">
              <Image
                src={qrDataUrl}
                alt="放大版專案成員邀請 QR Code"
                width={288}
                height={288}
                unoptimized
                className="w-full h-full object-contain select-none"
              />
            </div>

            <p className="text-xs text-slate-500 mt-4">{expiryText}</p>

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={handleDownload}
                disabled={isDownloading}
                className="flex-1 flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Download size={15} />
                {isDownloading ? '匯出中...' : '下載 QR Code'}
              </button>
              <button
                type="button"
                onClick={() => setIsExpanded(false)}
                className="flex-1 rounded-xl bg-slate-900 py-2.5 text-xs font-bold text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                關閉
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
