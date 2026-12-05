'use client'

import { SettingsPanel } from "@/components/SettingsPanel";
import { useParams } from 'next/navigation';
import { Sliders } from "lucide-react";

export default function SettingsPage() {
  const params = useParams();
  
  // 🌟 安全定錨：支援陣列防呆，精準抓取當前小說 ID
  const rawNovelId = params?.novelId;
  const novelId = Array.isArray(rawNovelId) ? rawNovelId[0] : (rawNovelId as string);

  // 🌟 邊界防禦機制：若路由解析尚未完成，顯示 Loading 骨架屏
  if (!novelId) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-2">
          <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-xs font-semibold text-slate-400">正在初始化時空序列...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full h-full bg-slate-50/50 flex flex-col overflow-hidden">
      {/* 🌟 頂部控制列 */}
      <header className="w-full bg-white border-b border-slate-200/80 px-3 py-2 sm:px-6 sm:py-4 flex items-center justify-between shadow-sm shrink-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <div className="flex items-center gap-1.5 text-slate-900 font-bold text-lg tracking-wide">
            <Sliders size={18} className="text-blue-500" />
            <span>全域設定集工作台</span>
          </div>
          <div className="hidden md:block h-4 w-[1px] bg-slate-200 mx-2" />
          <p className="hidden md:block text-xs text-slate-400 mt-0.5">
            動態調度當前作品的關係圖譜、歷史時序與雙軌制多紀元曆法規則
          </p>
        </div>
      </header>

      {/* 主體畫布區：填滿剩餘高度並交由內部組件調度滾動 */}
      <main className="min-h-0 flex-1 w-full overflow-hidden bg-white">
        <SettingsPanel projectId={novelId} />
      </main>
    </div>
  );
}