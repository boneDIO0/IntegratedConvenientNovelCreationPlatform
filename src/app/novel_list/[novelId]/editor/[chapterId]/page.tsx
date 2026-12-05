"use client";

import { useParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import Editor from '@/components/Editor'
import { useEditorUI } from '@/contexts/EditorUIContext'
import { RotateCcw, Trash2, X, History, Search, SearchX } from "lucide-react"

export default function ChapterEditorPage() {
  const {
    activeOverlay,
    setActiveOverlay,
    versions,
    setVersions,
    setLatestRestoredContent,
    setLatestRestoredUpdatedAt,
    fetchVersions,
    isLoadingVersions,
    isEditable,
    previewVersion,
    setPreviewVersion
  } = useEditorUI();

  // 🌟 安全提取路由參數
  const params = useParams();
  const novelId = (params?.novelId as string) || '';
  const chapterId = (params?.chapterId as string) || '';

  const [initialData, setInitialData] = useState<{ title: string; content: any; status: string; updatedAt: string | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // 🌟 切換章節或卸載時清除殘留的歷史版本預覽與側欄，避免舊章節內容蓋到新章節
  useEffect(() => {
    setPreviewVersion(null);
    setActiveOverlay('none');
    return () => {
      setPreviewVersion(null);
      setActiveOverlay('none');
    };
  }, [novelId, chapterId, setPreviewVersion, setActiveOverlay]);

  // 🌟 核心修正：只在 novelId 或 chapterId 實際改變時才發送請求，切斷所有函式參照依賴
  useEffect(() => {
    if (!novelId || !chapterId) return;

    let isMounted = true;
    setLoading(true);
    setLoadError(null);
    setInitialData(null);

    const loadChapter = async () => {
      try {
        const res = await fetch(`/api/projects/${novelId}/chapters/${chapterId}`);
        if (!res.ok) throw new Error(res.status === 404 ? "找不到此章節" : "讀取章節失敗");

        const chapter = await res.json();
        const isEmptyContent = !chapter.content || (typeof chapter.content === 'object' && Object.keys(chapter.content).length === 0);

        if (isMounted) {
          setInitialData({
            title: chapter.title || '',
            content: isEmptyContent ? '<p>開始你的創作...</p>' : chapter.content,
            status: chapter.status || 'DRAFT',
            updatedAt: chapter.updatedAt ? String(chapter.updatedAt) : null,
          });
          setLoading(false);
        }
      } catch (error) {
        console.error("載入章節出錯:", error);
        if (isMounted) {
          setLoading(false);
          setLoadError(error instanceof Error ? error.message : "無法載入章節資料，請檢查網路連線或確認章節是否存在！");
        }
      }
    };

    loadChapter();
    fetchVersions(novelId, chapterId);

    return () => {
      isMounted = false;
    };
  }, [novelId, chapterId]);

  const handleRestoreVersion = async (versionId: string) => {
    if (!confirm("確定要將內文還原至此版本嗎？現有未存檔的修改將會被覆蓋。")) return;

    try {
      const res = await fetch(`/api/projects/${novelId}/chapters/${chapterId}/versions/${versionId}`, {
        method: "POST",
      });

      if (res.ok) {
        const data = await res.json();
        setLatestRestoredUpdatedAt(data.updatedAt ? String(data.updatedAt) : null);
        setLatestRestoredContent(data.content);
        setActiveOverlay('none');
        alert("章節內容已成功倒滾還原！");
      } else {
        alert("還原失敗，請稍後再試");
      }
    } catch (error) {
      console.error("還原請求出錯:", error);
      alert("伺服器發生錯誤，請稍後再試");
    }
  };

  const handleDeleteVersion = async (versionId: string) => {
    if (!confirm("確定要抹除這筆歷史紀錄嗎？此動作無法復原。")) return;

    try {
      const res = await fetch(`/api/projects/${novelId}/chapters/${chapterId}/versions/${versionId}`, {
        method: "DELETE",
      });

      if (res.ok) {
        setVersions(versions.filter((v) => v.id !== versionId));
        if (previewVersion?.id === versionId) {
          setPreviewVersion(null);
        }
      } else {
        alert("刪除失敗");
      }
    } catch (error) {
      console.error("刪除請求出錯:", error);
    }
  };

  if (loading) {
    return (
      <div className="h-full w-full flex flex-col items-center justify-center text-slate-500 font-medium bg-[#f8f9fa]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-slate-700 mb-3" />
        載入章節內容中...
      </div>
    );
  }

  if (loadError || !initialData) {
    return (
      <div className="h-full w-full flex flex-col items-center justify-center gap-4 text-slate-600 bg-[#f8f9fa] p-6 text-center">
        <p className="text-base font-bold text-red-600">{loadError || "無法載入章節內容"}</p>
        <a
          href={`/novel_list/${novelId}`}
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 transition-colors"
        >
          返回章節列表
        </a>
      </div>
    );
  }

  return (
    <div className="h-full w-full bg-[#f8f9fa] flex flex-col overflow-hidden relative">

      <div className="min-h-0 flex-1 flex overflow-hidden relative w-full">

        {/* 🚀 1. 編輯器主要區塊 */}
        <div className="w-full h-full flex flex-col transition-all duration-300 min-w-0">
          <Editor
            key={`${novelId}-${chapterId}`}
            novelId={novelId}
            chapterId={chapterId}
            initialTitle={initialData.title}
            initialContent={initialData.content}
            initialUpdatedAt={initialData.updatedAt}
            isEditable={isEditable}
            initialStatus={initialData.status}
          />
        </div>

        {/* 🚀 2. 章節內文歷史紀錄側邊欄 */}
        {activeOverlay === 'version' && (
          <aside className="absolute inset-y-0 right-0 w-full sm:max-w-80 bg-white border-l border-slate-200 z-50 flex flex-col shadow-2xl animate-in slide-in-from-right duration-200">
            <header className="p-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <h4 className="font-bold text-slate-800 flex items-center gap-2">
                <History size={18} className="text-purple-600" /> 版本歷史時光機
              </h4>
              <button
                aria-label="關閉版本紀錄"
                onClick={() => setActiveOverlay('none')}
                className="p-1 hover:bg-slate-200 rounded-lg text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </header>

            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/50">
              {isLoadingVersions ? (
                <p className="text-sm text-slate-400 text-center mt-6 animate-pulse">從資料庫載入中...</p>
              ) : versions.length === 0 ? (
                <p className="text-sm text-slate-400 text-center mt-6">目前此章節尚無任何歷史版本點。</p>
              ) : (
                versions.map((ver) => {
                  const isPreviewing = previewVersion?.id === ver.id;
                  const authorName = ver.author?.name || '未知寫手';
                  const authorImage = ver.author?.image;
                  const isAutoSave = ver.isAutoSave;
                  const versionName = ver.name;

                  return (
                    <div
                      key={ver.id}
                      className={`p-3 border rounded-xl bg-white shadow-sm transition-all ${
                        isPreviewing
                          ? 'border-purple-500 ring-2 ring-purple-100'
                          : 'border-slate-200 hover:border-purple-300'
                      }`}
                    >
                      <div className="flex justify-between items-start mb-2">
                        <div className="flex items-center gap-1.5">
                          {authorImage ? (
                            <img src={authorImage} alt={authorName} className="w-5 h-5 rounded-full object-cover border border-slate-200" />
                          ) : (
                            <div className="w-5 h-5 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center text-[10px] font-bold">
                              {authorName.charAt(0)}
                            </div>
                          )}
                          <span className="text-xs font-bold text-slate-700">{authorName}</span>
                        </div>
                        {isAutoSave ? (
                          <span className="text-[10px] bg-slate-100 text-slate-500 border border-slate-200 px-1.5 py-0.5 rounded font-medium">
                            自動存檔
                          </span>
                        ) : (
                          <span className="text-[10px] bg-blue-50 text-blue-600 border border-blue-100 px-1.5 py-0.5 rounded font-bold">
                            手動存檔
                          </span>
                        )}
                      </div>

                      {versionName && (
                        <p className="text-sm font-bold text-slate-800 break-all mb-0.5">
                          {versionName}
                        </p>
                      )}
                      <p className="text-xs font-semibold text-slate-500">
                        {new Date(ver.createdAt).toLocaleString()}
                      </p>
                      <p className={`text-xs text-slate-600 mt-1.5 break-all ${versionName ? 'opacity-80' : 'font-medium'}`}>
                        {ver.commitMsg || "無備註"}
                      </p>

                      <div className="mt-3 flex justify-end items-center gap-1.5 pt-2 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => {
                            if (isPreviewing) {
                              setPreviewVersion(null);
                            } else {
                              setPreviewVersion(ver);
                              if (window.matchMedia('(max-width: 39.999rem)').matches) {
                                setActiveOverlay('none');
                              }
                            }
                          }}
                          className={`flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                            isPreviewing
                              ? 'bg-purple-600 text-white shadow-sm'
                              : 'bg-purple-50 text-purple-700 hover:bg-purple-100'
                          }`}
                        >
                          {isPreviewing ? <SearchX size={12} /> : <Search size={12} />}
                          {isPreviewing ? '退出預覽' : '閱覽'}
                        </button>

                        {isEditable && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleRestoreVersion(ver.id)}
                              className="flex items-center gap-1 text-xs bg-emerald-50 text-emerald-700 px-2.5 py-1.5 rounded-lg hover:bg-emerald-100 transition-colors font-medium cursor-pointer"
                            >
                              <RotateCcw size={12} /> 還原
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteVersion(ver.id)}
                              className="flex items-center gap-1 text-xs bg-red-50 text-red-600 px-2 py-1.5 rounded-lg hover:bg-red-100 transition-colors font-medium cursor-pointer"
                            >
                              <Trash2 size={12} /> 刪除
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}