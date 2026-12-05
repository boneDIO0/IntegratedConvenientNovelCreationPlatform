'use client'

import { useState, useEffect, useRef } from "react";
import SettingsSidebar from "@/components/SettingsSidebar";
import CharacterForm from "@/components/CharacterForm";
import RelationGraph from "@/components/RelationGraph"; 
import { SettingItem } from "@/types";
import FactionForm from "@/components/FactionForm";
import ItemForm from "@/components/ItemForm";
import EventForm from "@/components/EventForm";
import TimelineView from "@/components/TimelineView";
import DynamicForm from "@/components/DynamicForm";
import { CalendarConfig } from "@/lib/calendarEngine"; 
import CalendarConfigForm from "@/components/CalendarConfigForm"; 
import { useEditorUI } from "@/contexts/EditorUIContext";
import { useRouter } from "next/navigation";
import LocationForm from './LocationForm'; 
import { useSession } from "next-auth/react";
import { BellRing, Download, List, X } from "lucide-react";
import ImportSettingsModal from "./ImportSettingsModal";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";

interface SettingsPanelProps {
  projectId: string;
  chapterId?: string;
}

export function SettingsPanel({ projectId, chapterId }: SettingsPanelProps) {
  const { isEditable } = useEditorUI();
  const router = useRouter();
  const [settingsData, setSettingsData] = useState<{ category: string; items: SettingItem[] }[]>([]);
  const [globalAllSettings, setGlobalAllSettings] = useState<{ category: string; items: SettingItem[] }[]>([]);
  const [selectedItem, setSelectedItem] = useState<SettingItem | null>(null);
  const [calendarConfig, setCalendarConfig] = useState<CalendarConfig | undefined>(undefined);
  const [saveTick, setSaveTick] = useState(0);
  const [versionDraft, setVersionDraft] = useState({ itemId: '', name: '' });
  const [saveFeedback, setSaveFeedback] = useState<{
    itemId: string;
    status: 'saving' | 'saved' | 'error';
    message: string;
  } | null>(null);
  const settingWriteRef = useRef(false);
  const isSavingSetting = saveFeedback?.status === 'saving';

  const [viewMode, setViewMode] = useState<'form' | 'graph' | 'timeline' | 'chapter_manager'>(
    chapterId ? 'chapter_manager' : 'form'
  );
  
  const [highlightedIds, setHighlightedIds] = useState<string[] | null>(null);
  const [hasChanges, setHasChanges] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  // 🌟 核心防護旗標：正在儲存中或剛重載完成時，忽略子組件冒泡上來的 onDirty
  const isSavingOrResettingRef = useRef(false);

  const { data: session } = useSession();
  const [externalUpdate, setExternalUpdate] = useState<{ authorName: string, latestData: any } | null>(null);

  const [isLocalHistoryOpen, setIsLocalHistoryOpen] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);

  useEffect(() => {
    if (saveFeedback?.status !== 'saved') return;
    const timer = window.setTimeout(() => {
      setSaveFeedback(current => current === saveFeedback ? null : current);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [saveFeedback]);

  // 🌟 核心工具函式：精準判定當前項目的真實表單型別 (formType)
  const resolveFormType = (item: SettingItem | null | undefined): string => {
    if (!item) return "custom";
    const itemAny = item as any;
    
    // 1. 優先看明確標註的 formType
    if (itemAny.formType) return itemAny.formType;
    if (itemAny.content?.formType) return itemAny.content.formType;

    // 2. 次優先：若 category 恰好等於標準英文型別
    const cat = (item.category || "").toLowerCase();
    if (['character', 'faction', 'item', 'event', 'location'].includes(cat)) {
      return cat;
    }

    // 3. 次次優先：依中文目錄名稱智慧推斷
    if (cat.includes('人物') || cat.includes('角色')) return 'character';
    if (cat.includes('組織') || cat.includes('陣營') || cat.includes('勢力')) return 'faction';
    if (cat.includes('物品') || cat.includes('道具') || cat.includes('裝備')) return 'item';
    if (cat.includes('事件') || cat.includes('歷史')) return 'event';
    if (cat.includes('地點') || cat.includes('場景') || cat.includes('世界')) return 'location';

    return "custom";
  };

  const handleRestoreVersion = async (timestamp: number) => {
    if (!selectedItem) return;
    try {
      console.log(`⏳ [時光機前端] 開始發送還原，目標時間戳記: ${timestamp}`);

      const res = await fetch(`/api/settings/${selectedItem.id}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timestamp })
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || "後端還原失敗");
      }

      const dbEntity = await res.json();
      const dbContent = dbEntity.content && typeof dbEntity.content === 'object' ? dbEntity.content : {};

      const alignedItem = {
        ...dbContent,
        ...dbEntity,
        name: dbEntity.title || dbEntity.name,
        category: dbContent.category || dbEntity.category || 'custom',
        formType: dbContent.formType || dbEntity.formType || resolveFormType(dbEntity),
        updatedAt: dbEntity.updatedAt,
        content: dbEntity.content
      };

      alert("🎉 項目已成功還原至該歷史存檔點！");

      isSavingOrResettingRef.current = true;
      setSelectedItem(alignedItem);
      setHasChanges(false);
      await fetchSettings();
      setTimeout(() => {
        isSavingOrResettingRef.current = false;
        setHasChanges(false);
      }, 150);
    } catch (error: any) {
      console.error("🔴 還原執行中斷:", error);
      alert(`⚠️ 還原失敗: ${error.message || "未知錯誤"}`);
    }
  };

  const handleDeleteVersion = async (timestamp: number) => {
    if (!selectedItem) return;
    try {
      const res = await fetch(`/api/settings/${selectedItem.id}/versions/${timestamp}`, {
        method: 'DELETE',
      });

      if (!res.ok) throw new Error("刪除失敗");
      alert("🎉 歷史備份已成功刪除！");

      await fetchSettings();
      const updatedRes = await fetch(`/api/settings/${selectedItem.id}`);
      if (updatedRes.ok) {
        const latest = await updatedRes.json();
        const latestContent = latest.content && typeof latest.content === 'object' ? latest.content : {};
        isSavingOrResettingRef.current = true;
        setSelectedItem({
          ...latestContent,
          ...latest,
          name: latest.title || latest.name || selectedItem.name,
          category: latestContent.category || latest.category || 'custom',
          formType: latestContent.formType || latest.formType || resolveFormType(latest),
          updatedAt: latest.updatedAt,
          content: latest.content,
        });
        setTimeout(() => {
          isSavingOrResettingRef.current = false;
        }, 150);
      }
    } catch (error) {
      console.error("刪除版本出錯:", error);
      alert("⚠️ 刪除歷史版本失敗。");
    }
  };

  const fetchSettings = async () => {
    try {
      const calendarRes = await fetch(`/api/projects/${projectId}/calendar`);
      if (calendarRes.ok) {
        const calendarResult = await calendarRes.json();
        if (calendarResult.status === "success") {
          setCalendarConfig(calendarResult.data);
        }
      }

      let url = `/api/settings?projectId=${projectId}`;
      if (chapterId) {
        url += `&chapterId=${chapterId}`;
      }

      const res = await fetch(url);
      if (!res.ok) throw new Error('讀取資料失敗');
      const data = await res.json();
      setSettingsData(data);

      const globalRes = await fetch(`/api/settings?projectId=${projectId}`);
      if (globalRes.ok) {
        const globalData = await globalRes.json();
        setGlobalAllSettings(Array.isArray(globalData) ? globalData : []);
      }
    } catch (error) {
      console.error('無法連線到資料庫:', error);
    } finally {
      setIsLoading(false);
    }
  };

  // 靜默輪詢
  const silentFetchSettings = async () => {
    try {
      let listUrl = `/api/settings?projectId=${projectId}`;
      if (chapterId) listUrl += `&chapterId=${chapterId}`;
      const listRes = await fetch(listUrl);
      if (listRes.ok) {
        const listData = await listRes.json();
        setSettingsData(listData);
      }
      
      if (selectedItem) {
        const itemRes = await fetch(`/api/settings/${selectedItem.id}`);
        if (!itemRes.ok) return;
        
        const dbItem = await itemRes.json();
        const dbContent = dbItem.content || {};
        const dbVersions = Array.isArray(dbContent.versions) ? dbContent.versions : [];

        const currentContent = (selectedItem as any).content || {};
        const currentVersions = Array.isArray(currentContent.versions) ? currentContent.versions : [];

        if (dbVersions.length > currentVersions.length) {
          const latestVersion = dbVersions[dbVersions.length - 1];
          
          const isUpdatedByMe = 
            session?.user?.id && 
            latestVersion?.authorId && 
            latestVersion.authorId === session.user.id;

          if (!isUpdatedByMe) {
            setExternalUpdate({
              authorName: latestVersion?.authorName || '其他協作者',
              latestData: dbItem
            });
          }
        }
      }
    } catch (error) {
      console.warn('靜默更新失敗，可能是網路不穩');
    }
  };

  useEffect(() => {
    if (!isEditable) return;
    const interval = setInterval(() => {
      silentFetchSettings();
    }, 30 * 1000);
    return () => clearInterval(interval);
  }, [projectId, chapterId, selectedItem, isEditable, session?.user?.id]);

  const handleLoadExternalUpdate = () => {
    if (!externalUpdate?.latestData) return;
    const isSure = window.confirm("載入最新版本將會覆蓋您畫面上尚未存檔的變更，確定要載入嗎？");
    if (isSure) {
      const dbItem = externalUpdate.latestData;
      const dbContent = dbItem.content && typeof dbItem.content === 'object' ? dbItem.content : {};
      
      const alignedItem = {
        ...dbContent,
        ...dbItem,
        name: dbItem.title || dbItem.name,
        category: dbContent.category || dbItem.category || 'custom',
        formType: dbContent.formType || dbItem.formType || resolveFormType(dbItem),
        updatedAt: dbItem.updatedAt,
        content: dbItem.content
      };

      isSavingOrResettingRef.current = true;
      setSelectedItem(alignedItem);
      setHasChanges(false);
      setExternalUpdate(null);
      setTimeout(() => {
        isSavingOrResettingRef.current = false;
        setHasChanges(false);
      }, 150);
    }
  };

  useEffect(() => {
    if (projectId) {
      fetchSettings();
      if (chapterId) {
        setViewMode('chapter_manager');
        setSelectedItem(null);
      }
    }
  }, [projectId, chapterId]); 

  const confirmLeave = () => {
    if (settingWriteRef.current) return false;
    if (hasChanges) {
      const isUserSure = window.confirm("⚠️ 您有未儲存的變更！如果離開，目前修改的內容將會消失。確定要離開嗎？");
      if (isUserSure) {
        setHasChanges(false); 
        return true;          
      }
      return false; 
    }
    return true; 
  };

  const handleToggleSettingToChapter = async (entityId: string, isChecked: boolean) => {
    if (!chapterId) return;
    try {
      const res = await fetch(`/api/settings`, {
        method: 'PATCH', 
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: isChecked ? 'connect_chapter' : 'disconnect_chapter',
          chapterId: chapterId,
          entityId: entityId
        })
      });

      if (!res.ok) throw new Error('同步章節設定失敗');
      await fetchSettings();
    } catch (error) {
      console.error(error);
      alert('⚠️ 關聯章節要素失敗，請確認資料庫狀態。');
    }
  };

  // 🎯 核心修復：存檔前徹底剝離 versions 防止自我嵌套，並同步快取與背景靜默 fetch
  const handleUpdateItem = async (updatedItem: SettingItem) => {
    if (!isEditable || settingWriteRef.current) return;
    const itemId = updatedItem.id;
    const versionName = (versionDraft.itemId === itemId ? versionDraft.name.trim() : '') || null;

    const currentResolvedType = resolveFormType(updatedItem);

    // 🌟 1. 關鍵剝離：絕不能把 versions 或舊 updatedAt 塞回 content 內部造成膨脹與樂觀鎖誤判
    const { 
      versions: _ignoreVersions, 
      content: rawContent,
      updatedAt: _ignoreUpdatedAt,
      createdAt: _ignoreCreatedAt,
      deletedAt: _ignoreDeletedAt,
      ...cleanItemProps 
    } = (updatedItem as any);

    const cleanRawContent = typeof rawContent === 'object' && rawContent !== null
      ? { ...rawContent }
      : {};
    delete cleanRawContent.versions;
    delete cleanRawContent.updatedAt;
    delete cleanRawContent.createdAt;
    delete cleanRawContent.deletedAt;

    const consolidatedItem = {
      ...cleanItemProps,
      formType: currentResolvedType,
      category: cleanItemProps.category || 'custom',
      content: {
        ...cleanRawContent,
        ...cleanItemProps,
        formType: currentResolvedType,
      }
    };

    settingWriteRef.current = true;
    setSaveFeedback({ itemId, status: 'saving', message: '儲存中…' });

    try {
      const res = await fetch(`/api/settings/${consolidatedItem.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          ...consolidatedItem, 
          saveVersion: true, 
          versionName: versionName,
          expectedUpdatedAt: (selectedItem as { updatedAt?: string } | null)?.updatedAt ?? null,
        })
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || errorData.message || `請求失敗（${res.status}）`);
      }

      const latestEntityFromDB = await res.json();
      const dbContent = latestEntityFromDB.content && typeof latestEntityFromDB.content === 'object' ? latestEntityFromDB.content : {};

      const alignedUpdatedItem = {
        ...dbContent,
        ...latestEntityFromDB,
        category: consolidatedItem.category || dbContent.category || 'custom',
        formType: consolidatedItem.formType || dbContent.formType || latestEntityFromDB.formType || currentResolvedType,
        name: latestEntityFromDB.title || latestEntityFromDB.name || consolidatedItem.name,
        updatedAt: latestEntityFromDB.updatedAt,
        content: latestEntityFromDB.content,
      };

      setSelectedItem(alignedUpdatedItem);
      setSaveTick(prev => prev + 1);
      setHasChanges(false);
      setVersionDraft(draft => draft.itemId === itemId ? { itemId: '', name: '' } : draft);
      setSaveFeedback({ itemId, status: 'saved', message: '已儲存設定' });

      // 2. 本地立即更新側邊欄與全域快取
      setSettingsData(prevData =>
        prevData.map(group => ({
          ...group,
          items: group.items.map(item => item.id === alignedUpdatedItem.id ? alignedUpdatedItem : item)
        }))
      );

      setGlobalAllSettings(prevGlobal =>
        prevGlobal.map(group => ({
          ...group,
          items: group.items.map(item => item.id === alignedUpdatedItem.id ? alignedUpdatedItem : item)
        }))
      );

    } catch (error) {
      setHasChanges(true);
      setSaveFeedback({
        itemId,
        status: 'error',
        message: '儲存失敗：' + (error instanceof Error ? error.message : '請檢查網路連線'),
      });
    } finally {
      settingWriteRef.current = false;
    }
  };

  const handleEventHighlight = (ids: string[]) => {
    if (!confirmLeave()) return; 
    setHighlightedIds(ids);
    setViewMode('graph'); 
  };

  const handleNodeSelectFromGraph = (nodeId: string) => {
    if (nodeId === "project-calendar-config") return;
    for (const group of settingsData) {
      const found = group.items.find(item => item.id === nodeId);
      if (found) {
        const alignedItem: SettingItem = {
          ...found,
          name: found.name || "未命名項目",
          category: found.category || "custom",
          description: found.description || "",
          formType: resolveFormType(found)
        } as any;

        isSavingOrResettingRef.current = true;
        setSelectedItem(alignedItem); 
        setViewMode('form');
        setHasChanges(false);
        setTimeout(() => {
          isSavingOrResettingRef.current = false;
          setHasChanges(false);
        }, 150);
        break;
      }
    }
  };

  const handleAddItem = async (categoryName: string, type: string) => {
    if (!isEditable || !confirmLeave()) return;
    settingWriteRef.current = true;
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          categoryName: categoryName,
          type: type, 
          formType: type,
          item: { name: "未命名新項目", formType: type },
          projectId: projectId 
        })
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || '新增至資料庫失敗');
      }
      const realItem = await res.json();

      const alignedRealItem = {
        ...realItem,
        formType: type || resolveFormType(realItem)
      };

      if (chapterId) {
        await fetch(`/api/settings`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'connect_chapter', chapterId, entityId: realItem.id })
        });
      }

      setSelectedItem(alignedRealItem);
      setViewMode('form');
      setIsMobileSidebarOpen(false);
      setExternalUpdate(null);
      setHasChanges(false);
      void fetchSettings();
    } catch (error) {
      alert('新增設定失敗：' + (error instanceof Error ? error.message : '請檢查網路連線'));
    } finally {
      settingWriteRef.current = false;
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    if (!confirm("⚠️ 確定要永久刪除此設定項目嗎？這將會一併解除所有章節的登場勾選，且無法復原。")) return;
    setSettingsData(prevData => {
      return prevData.map(group => ({
        ...group,
        items: group.items.filter(item => item.id !== itemId)
      }));
    });
    setGlobalAllSettings(prevGlobal => {
      return prevGlobal.map(group => ({
        ...group,
        items: group.items.filter(item => item.id !== itemId)
      }));
    });
    if (selectedItem?.id === itemId) {
      setSelectedItem(null);
      if (chapterId) setViewMode('chapter_manager');
    }
    try {
      const res = await fetch(`/api/settings/${itemId}`, { 
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId }) 
      });

      if (!res.ok) throw new Error("資料庫刪除失敗");
    } catch (error) {
      console.error("刪除雲端同步失敗:", error);
    }
  };

  const handleAddCategory = async (newCategoryName: string) => {
    const trimmed = newCategoryName.trim();
    if (!trimmed) return;
    const exists = globalAllSettings.some((g) => g.category === trimmed) || settingsData.some((g) => g.category === trimmed);
    if (exists) {
      alert(`目錄「${trimmed}」已經存在！`);
      return;
    }
    setSettingsData(prev => [...prev, { category: trimmed, items: [] }]);
    setGlobalAllSettings(prev => [...prev, { category: trimmed, items: [] }]);
    try {
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          type: 'new_category',
          name: trimmed,
          categoryName: trimmed,
          projectId 
        })
      });
    } catch (error) {
      console.error('新增目錄失敗:', error);
    }
  };

  const handleDeleteCategory = async (categoryName: string) => {
    if (confirm(`確定要刪除「${categoryName}」目錄嗎？`)) {
      setSettingsData(prev => prev.filter(g => g.category !== categoryName));
      setGlobalAllSettings(prev => prev.filter(g => g.category !== categoryName));
      setSelectedItem(null);
      if (chapterId) setViewMode('chapter_manager');
      try {
        await fetch('/api/settings', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'delete_category', categoryName, projectId })
        });
      } catch (error) {
        console.error('刪除目錄失敗:', error);
      }
    }
  };

  const handleRenameCategory = async (oldName: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed || oldName === trimmed) return;
    setSettingsData(prev => prev.map(g => g.category === oldName ? { ...g, category: trimmed } : g));
    setGlobalAllSettings(prev => prev.map(g => g.category === oldName ? { ...g, category: trimmed } : g));
    try {
      await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rename_category', oldName, newName: trimmed, projectId })
      });
    } catch (error) {
      console.error('重新命名目錄失敗:', error);
    }
  };

  // 🌟 安全包裝的 onDirty 觸發器：過濾初始化與存檔重載時的誤觸
  const handleMarkDirty = () => {
    if (!isSavingOrResettingRef.current) {
      setHasChanges(true);
    }
  };

  if (isLoading) {
    return (
      <div className="h-full bg-slate-50 flex flex-col items-center justify-center">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-slate-900 mb-4"></div>
        <p className="text-sm text-slate-500 font-medium">正在連線雲端資料庫...</p>
      </div>
    );
  }

  // 取得當前選取項目的有效表單型別
  const currentActiveFormType = resolveFormType(selectedItem);

  return (
    <div className="relative flex h-full w-full min-w-0 bg-slate-50 flex-col lg:flex-row overflow-hidden">
      {saveFeedback && saveFeedback.itemId === selectedItem?.id && viewMode === 'form' && (
        <p
          role={saveFeedback.status === 'error' ? 'alert' : 'status'}
          className={cn(
            'pointer-events-none fixed inset-x-3 bottom-3 z-50 mx-auto w-fit max-w-[calc(100%-1.5rem)] rounded-lg border bg-white px-4 py-2 text-sm font-medium shadow-lg',
            saveFeedback.status === 'error' ? 'border-red-200 text-red-700' : 'border-slate-200 text-slate-700'
          )}
        >
          {saveFeedback.message}
        </p>
      )}
      <aside id="settings-sidebar" className={cn(
        "absolute inset-0 z-20 min-h-0 flex-col bg-white lg:static lg:z-auto lg:flex lg:w-72 lg:shrink-0 lg:border-r lg:border-slate-200 xl:w-80",
        isMobileSidebarOpen ? "flex" : "hidden"
      )}>
        <div className="flex items-center justify-between border-b border-slate-100 px-3 py-1 lg:hidden">
          <h2 className="font-semibold text-slate-800">設定項目</h2>
          <button type="button" onClick={() => setIsMobileSidebarOpen(false)} aria-label="關閉設定項目" className="grid size-10 place-items-center rounded-lg text-slate-600 hover:bg-slate-100">
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 lg:p-4">
          <SettingsSidebar
            data={settingsData}
            onSelect={(item) => {
              if (!confirmLeave()) return;

              // 🌟 核心修復：從最新的 settingsData 或 globalAllSettings 中取出包含最新 formType 的物件本體
              const latestItemFromState = settingsData
                .flatMap(g => g.items)
                .find(i => i.id === item.id) || item;

              const aligned = {
                ...latestItemFromState,
                formType: resolveFormType(latestItemFromState)
              };

              isSavingOrResettingRef.current = true;
              setSelectedItem(aligned);
              setViewMode('form');
              setIsMobileSidebarOpen(false);
              setHasChanges(false);
              setExternalUpdate(null);
              setTimeout(() => {
                isSavingOrResettingRef.current = false;
                setHasChanges(false);
              }, 150);
            }}
            selectedId={selectedItem?.id}
            onAdd={handleAddItem}
            onDelete={handleDeleteItem}
            onAddCategory={handleAddCategory}
            onDeleteCategory={handleDeleteCategory}
            onRenameCategory={handleRenameCategory}
          />
        </div>
      </aside>

      {/* 🎯 右側主舞台 */}
      <main className="flex-1 min-h-0 min-w-0 overflow-y-auto p-3 md:p-8 flex flex-col h-full">
        <div className="mx-auto w-full max-w-5xl flex-1 flex flex-col h-full min-w-0">
          
          {externalUpdate && (
            <div className="bg-amber-100 text-amber-800 px-3 sm:px-6 py-2.5 flex flex-wrap gap-2 items-center justify-between text-sm shadow-sm border border-amber-200 rounded-lg mb-4 animate-in slide-in-from-top duration-300 shrink-0">
              <div className="flex items-center gap-2 font-medium">
                <BellRing className="w-4 h-4 text-amber-600 animate-bounce" />
                <span>✨ <strong>{externalUpdate.authorName}</strong> 剛剛更新了這個設定項目！</span>
              </div>
              <div className="flex items-center gap-3">
                <button
                  onClick={() => setExternalUpdate(null)}
                  className="text-amber-600 hover:text-amber-800 text-xs font-semibold transition-colors"
                >
                  先不要 (保留我的)
                </button>
                <button
                  onClick={handleLoadExternalUpdate}
                  className="bg-amber-500 hover:bg-amber-600 text-white font-bold px-3 py-1.5 rounded-lg transition-colors shadow-sm text-xs"
                >
                  載入最新版本
                </button>
              </div>
            </div>
          )}

          {/* 上方導覽列 */}
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4 flex-shrink-0 w-full min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-4">
              <h1 className="min-w-0 text-xl sm:text-2xl font-bold text-slate-800 truncate">
                {viewMode === 'graph' ? '全域人物關係圖' : 
                 viewMode === 'chapter_manager' ? '🎬 本章登場要素配置' :
                 selectedItem ? `${selectedItem.name} ${hasChanges ? '*(已修改)' : '(編輯中)'}` : "未選取項目"}
              </h1>

              {selectedItem && selectedItem.id !== "project-calendar-config" && (viewMode === 'form' || !viewMode) && (
                <>
                  <select
                    value={currentActiveFormType}
                    disabled={!isEditable || isSavingSetting}
                    onChange={async (e) => {
                      if (!selectedItem) return;
                      if (!confirmLeave()) return;
                      const newType = e.target.value;
                      
                      const rawContent = (selectedItem as any).content && typeof (selectedItem as any).content === 'object'
                        ? (selectedItem as any).content
                        : {};

                      const updated: any = { 
                        ...selectedItem, 
                        formType: newType,
                        content: {
                          ...rawContent,
                          formType: newType
                        }
                      };
        
                      isSavingOrResettingRef.current = true;
                      setSelectedItem(updated);
                      setSaveTick(prev => prev + 1);

                      // 同步更新側邊欄與全域快取
                      setSettingsData(prevData =>
                        prevData.map(group => ({
                          ...group,
                          items: group.items.map(i => i.id === selectedItem.id ? updated : i)
                        }))
                      );

                      setGlobalAllSettings(prevGlobal =>
                        prevGlobal.map(group => ({
                          ...group,
                          items: group.items.map(i => i.id === selectedItem.id ? updated : i)
                        }))
                      );

                      try {
                        const switchRes = await fetch(`/api/settings/${selectedItem.id}`, {
                          method: 'PUT',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            ...updated,
                            expectedUpdatedAt: (selectedItem as { updatedAt?: string }).updatedAt ?? null,
                          }),
                        });
                        if (switchRes.ok) {
                          const savedEntity = await switchRes.json();
                          setSelectedItem(prev =>
                            prev && prev.id === savedEntity.id
                              ? { ...prev, updatedAt: savedEntity.updatedAt }
                              : prev
                          );
                        }
                        // 🌟 切換即時落庫後背景更新
                        fetchSettings();
                      } catch (error) {
                        console.error("轉生表單失敗:", error);
                      }
        
                      setTimeout(() => {
                        setHasChanges(false);
                        isSavingOrResettingRef.current = false;
                      }, 150);
                    }}
                    className="text-sm font-medium border border-slate-200 rounded-md px-3 py-1.5 bg-white text-slate-600 hover:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100 transition-all cursor-pointer shadow-sm disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                  >
                    <option value="character">👤 人物表單</option>
                    <option value="faction">🏛️ 組織表單</option>
                    <option value="item">⚔️ 物品表單</option>
                    <option value="event">📜 事件表單</option>
                    <option value="location">📍 地點表單</option>
                    <option value="custom">⚙️ 通用表單</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => setIsLocalHistoryOpen(!isLocalHistoryOpen)}
                    className={`px-3 py-1.5 rounded-md text-sm font-semibold transition-all flex items-center gap-1.5 shadow-sm border ${
                      isLocalHistoryOpen
                        ? "bg-purple-600 border-purple-600 text-white hover:bg-purple-700"
                        : "bg-purple-50 border-purple-100 text-purple-700 hover:bg-purple-100"
                    }`}
                  >
                    ⏳ 項目歷史
                  </button>
                </>
              )}
            </div>
            
            <div className="flex max-w-full flex-wrap gap-1.5 items-center">
              <button type="button" onClick={() => setIsMobileSidebarOpen(true)} aria-expanded={isMobileSidebarOpen} aria-controls="settings-sidebar" className="flex min-h-10 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 lg:hidden">
                <List size={16} /> 設定項目
              </button>
              {isEditable && !chapterId && (
                <button 
                  onClick={() => { if (!confirmLeave()) return; setIsImportModalOpen(true); }}
                  className="rounded-md border px-4 py-2 text-sm font-medium transition-colors bg-white text-slate-700 border-slate-300 hover:bg-slate-50 flex items-center gap-1.5 shadow-sm mr-2"
                >
                  <Download size={16} className="text-blue-500" /> 匯入設定集
                </button>
              )}
              
              <button 
                onClick={() => { if (!confirmLeave()) return; setViewMode('timeline'); setHighlightedIds(null); }}
                className={`rounded-md border px-4 py-2 text-sm font-medium transition-colors ${viewMode === 'timeline' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'}`}
              >
                ⏳ 歷史時間軸
              </button>

              <button 
                onClick={() => { if (!confirmLeave()) return; setViewMode('graph'); setHighlightedIds(null); }}
                className={`rounded-md border px-4 py-2 text-sm font-medium transition-colors ${viewMode === 'graph' ? 'bg-blue-50 text-blue-700 border-blue-200' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'}`}
              >
                🗺️ 檢視關係圖
              </button>

              {chapterId && (
                <button 
                  onClick={() => { if (!confirmLeave()) return; setViewMode('chapter_manager'); setSelectedItem(null); }}
                  className={`rounded-md border px-4 py-2 text-sm font-medium transition-colors ${viewMode === 'chapter_manager' ? 'bg-purple-50 text-purple-700 border-purple-200' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'}`}
                >
                  🎬 本章登場管理
                </button>
              )}
              
              {!chapterId && (
                <button 
                  onClick={() => setViewMode('form')}
                  className={`rounded-md border px-4 py-2 text-sm font-medium transition-colors ${viewMode === 'form' ? 'bg-slate-100 text-slate-900 border-slate-300' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'}`}
                >
                  📝 返回編輯器
                </button>
              )}
            </div>
          </div>
          
          {/* 下方核心表單展示區 */}
          <div className={`flex-1 w-full min-w-0 ${
            viewMode === 'chapter_manager' 
              ? 'flex flex-col gap-6' 
              : 'flex xl:flex-row flex-col gap-4 xl:gap-6 items-start'
          }`}>
            
            <div className="flex-1 w-full min-w-0 h-full">
               {viewMode === 'timeline' ? (
                  <TimelineView 
                    allSettings={globalAllSettings}       
                    calendarConfig={calendarConfig}       
                    filterTargetId={selectedItem?.id}     
                    onEventClick={handleEventHighlight}   
                  />
                ) : viewMode === 'graph' ? (
                    <RelationGraph allSettings={globalAllSettings} highlightedIds={highlightedIds} onNodeSelect={handleNodeSelectFromGraph} />
                ) : viewMode === 'chapter_manager' ? (
                    <div className="w-full min-w-0 rounded-lg border border-slate-200 bg-white p-3 sm:p-8 shadow-sm flex flex-col space-y-6 overflow-y-auto xl:max-h-[calc(100dvh-200px)]">
                      <div className="flex items-start justify-between border-b border-slate-100 pb-4 flex-shrink-0">
                        <div>
                          <h3 className="text-2xl font-bold text-slate-900 mb-1">🎬 本章登場設定管理</h3>
                          <p className="text-sm text-slate-500">
                            勾選下方項目以將角色、組織或道具拉入本章快捷側邊欄。未勾選的項目將在寫作時隱藏。
                          </p>
                        </div>
                        <button
                          onClick={() => {
                            setSelectedItem(null);
                            const firstItem = settingsData.flatMap(g => g.items)[0];
                            if (firstItem) {
                              const aligned = { ...firstItem, formType: resolveFormType(firstItem) };
                              isSavingOrResettingRef.current = true;
                              setSelectedItem(aligned);
                              setViewMode('form');
                              setHasChanges(false);
                              setTimeout(() => {
                                isSavingOrResettingRef.current = false;
                                setHasChanges(false);
                              }, 150);
                            } else {
                              setViewMode('form'); 
                            }
                          }}
                          className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg shadow-sm transition-all whitespace-nowrap"
                        >
                          ✨ 完成配置
                        </button>
                      </div>

                      <div className="space-y-6 flex-1 overflow-y-auto pr-1">
                        {globalAllSettings.map((group) => (
                          <div key={group.category} className="space-y-3 min-w-0">
                            <h4 className="font-bold text-xs text-slate-400 uppercase tracking-wider border-b border-slate-100 pb-1">
                              {group.category}
                            </h4>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
                              {group.items.map((item) => {
                                const chapterMatch = settingsData
                                  .flatMap((g) => g.items)
                                  .find((i) => i.id === item.id) as { isChapterAssigned?: boolean; isAssigned?: boolean } | undefined;
                                const isAssigned = Boolean(chapterMatch?.isChapterAssigned || chapterMatch?.isAssigned);

                                return (
                                  <label 
                                    key={item.id} 
                                    className={`flex items-center justify-between p-3 rounded-xl border transition-all cursor-pointer select-none min-w-0 ${
                                      isAssigned 
                                        ? 'border-blue-500 bg-blue-50/40 shadow-sm' 
                                        : 'border-slate-200 bg-white hover:border-slate-300'
                                    }`}
                                  >
                                    <div className="flex items-center gap-3 min-w-0 flex-1">
                                      <div className={`w-2 h-2 rounded-full flex-shrink-0 ${
                                        resolveFormType(item) === 'character' ? 'bg-blue-500' : 
                                        resolveFormType(item) === 'faction' ? 'bg-orange-500' : 
                                        resolveFormType(item) === 'location' ? 'bg-blue-600' : 
                                        'bg-emerald-500'
                                      }`} />
                                      <span className="text-sm font-semibold text-slate-800 truncate block">
                                        {item.name}
                                      </span>
                                    </div>
                                    <input 
                                      type="checkbox"
                                      checked={isAssigned}
                                      disabled={!isEditable}
                                      onChange={(e) => handleToggleSettingToChapter(item.id, e.target.checked)}
                                      className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer flex-shrink-0 ml-2"
                                    />
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                ) : selectedItem ? (
                  <fieldset
                    disabled={!isEditable || isSavingSetting}
                    className="w-full min-w-0 rounded-lg border border-slate-200 bg-white p-3 sm:p-8 shadow-sm overflow-x-auto"
                  >
                    {!isEditable && (
                      <div className="mb-6 flex items-center gap-2 rounded-md bg-slate-50 border border-slate-200 p-3 text-sm text-slate-600">
                        🔒 <span className="font-medium">唯讀模式</span>：你目前正在檢視此設定集，沒有編輯權限。
                      </div>
                    )}

                    {selectedItem.id === "project-calendar-config" ? (
                      <CalendarConfigForm
                        projectId={projectId}
                        initialConfig={calendarConfig as any}
                        isEditable={isEditable}
                        onSaveSuccess={(latestConfigFromBackend) => {
                          if (latestConfigFromBackend) {
                            setCalendarConfig(latestConfigFromBackend as any);
                          } else {
                            fetchSettings();
                          }
                          setHasChanges(false);
                        }}
                        onDirty={handleMarkDirty}
                      />
                    ) : (
                      <>
                        {isEditable && (
                          <div className="mb-5 flex flex-wrap items-end gap-x-4 gap-y-2 border-b border-slate-100 pb-3">
                            <div className="w-full min-w-0 sm:max-w-72">
                              <label htmlFor="setting-version-name" className="mb-1 block text-sm font-medium text-slate-600">
                                存檔名稱（選填）
                              </label>
                              <Input
                                id="setting-version-name"
                                type="text"
                                value={versionDraft.itemId === selectedItem.id ? versionDraft.name : ''}
                                onChange={(event) => setVersionDraft({ itemId: selectedItem.id, name: event.target.value })}
                              />
                            </div>
                          </div>
                        )}

                        {currentActiveFormType === 'character' && (
                          <CharacterForm
                            key={`${selectedItem.id}-${currentActiveFormType}-${saveTick}`}
                            item={selectedItem}
                            onSave={handleUpdateItem}
                            allSettings={globalAllSettings}
                            currentChapterSettings={
                              chapterId
                                ? settingsData.map((g) => ({
                                    ...g,
                                    items: g.items.filter((i: any) => Boolean(i.isChapterAssigned || i.isAssigned)),
                                  }))
                                : []
                            }
                            onDirty={handleMarkDirty}
                          />
                        )}

                        {currentActiveFormType === 'faction' && (
                          <FactionForm
                            key={`${selectedItem.id}-${currentActiveFormType}-${saveTick}`}
                            item={selectedItem}
                            allSettings={globalAllSettings} 
                            onSave={handleUpdateItem}
                            onDirty={handleMarkDirty}
                          />
                        )}

                        {currentActiveFormType === 'item' && (
                          <ItemForm
                            key={`${selectedItem.id}-${currentActiveFormType}-${saveTick}`}
                            item={selectedItem}
                            allSettings={globalAllSettings} 
                            onSave={handleUpdateItem}
                            onDirty={handleMarkDirty}
                          />
                        )}

                        {currentActiveFormType === 'event' && (
                          <EventForm
                            key={`${selectedItem.id}-${currentActiveFormType}-${saveTick}`}
                            item={selectedItem}
                            calendarConfig={calendarConfig}
                            allSettings={globalAllSettings}
                            onSave={handleUpdateItem}
                            onDirty={handleMarkDirty}
                          />
                        )}

                        {currentActiveFormType === 'location' && (
                          <LocationForm
                            key={`${selectedItem.id}-${currentActiveFormType}-${saveTick}`}
                            item={selectedItem}
                            allSettings={globalAllSettings}
                            onSave={handleUpdateItem}
                            onDirty={handleMarkDirty}
                          />
                        )}

                        {currentActiveFormType === 'custom' && (
                          <DynamicForm 
                            key={`${selectedItem.id}-${currentActiveFormType}-${saveTick}`} 
                            item={selectedItem}
                            onSave={handleUpdateItem}
                            onDirty={handleMarkDirty}
                          />
                        )}
                      </>
                    )}
                  </fieldset>
                ) : (
                  <div className="w-full flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-200 min-h-[400px] bg-slate-50/30 gap-4">
                    <span className="text-slate-400 font-medium">請從左側目錄選擇一個項目，或點擊右上角檢視全局視圖</span>
                    {isEditable && globalAllSettings.length === 0 && !chapterId && (
                      <button 
                        onClick={() => setIsImportModalOpen(true)}
                        className="mt-2 px-6 py-2.5 bg-white border border-slate-200 shadow-sm rounded-xl text-blue-600 font-bold hover:bg-blue-50 hover:border-blue-200 transition-all flex items-center gap-2"
                      >
                        <Download size={18} /> 從其他作品匯入設定集
                      </button>
                    )}
                  </div>
                )}
            </div>

            {/* 🎯 右側時光機歷史面板 */}
            {isLocalHistoryOpen && selectedItem && (
              <aside className="w-full xl:w-80 flex-shrink-0 border border-slate-200 bg-white p-3 sm:p-4 overflow-y-auto flex flex-col max-h-[min(36rem,calc(100dvh-8rem))] animate-in slide-in-from-right duration-200 shadow-sm rounded-xl">
                <div className="flex items-center justify-between mb-4 border-b border-slate-100 pb-2 flex-shrink-0">
                  <h3 className="font-bold text-slate-800 flex items-center gap-2">
                    ⏳ 項目版本時光機
                  </h3>
                  <button
                    type="button"
                    onClick={() => setIsLocalHistoryOpen(false)}
                    className="text-slate-400 hover:text-slate-600 text-sm font-semibold p-1"
                  >
                    ✕
                  </button>
                </div>

                <div className="flex-1 space-y-3 overflow-y-auto pr-1">
                  {(() => {
                    const itemAny = selectedItem as any;
                    const versions =
                      Array.isArray(itemAny.content?.versions) ? itemAny.content.versions :
                      Array.isArray(itemAny.versions) ? itemAny.versions :
                      [];

                    if (versions.length > 0) {
                      return versions
                        .slice()
                        .reverse()
                        .map((version: any, index: number) => {
                          const ts = version.timestamp || version.id || version.time;
                          const dateObject = new Date(Number(ts));
                          const isValidDate = !isNaN(dateObject.getTime());

                          const displayTime = isValidDate
                            ? dateObject.toLocaleString('zh-TW', { hour12: true })
                            : "未知儲存時間";

                          const authorName = version.authorName || '未知寫手';
                          const authorImage = version.authorImage;

                          return (
                            <div
                              key={ts || index}
                              className="p-4 bg-white border border-slate-200 rounded-xl shadow-sm hover:border-purple-400 hover:shadow-md transition-all group relative"
                            >
                              {isEditable && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (confirm(`確定要刪除此條歷史備份嗎？此動作無法復原。`)) {
                                      handleDeleteVersion(Number(ts));
                                    }
                                  }}
                                  className="absolute top-3 right-3 text-xs text-slate-400 hover:text-red-500 opacity-100 transition-opacity duration-150 p-2"
                                  title="刪除此版本"
                                >
                                  🗑️
                                </button>
                              )}

                              <div className="flex justify-between items-start mb-2 pr-6">
                                <div className="flex items-center gap-1.5">
                                  {authorImage ? (
                                    <img src={authorImage} alt={authorName} className="w-5 h-5 rounded-full object-cover border border-slate-200" />
                                  ) : (
                                    <div className="w-5 h-5 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center text-[10px] font-bold shrink-0">
                                      {authorName.charAt(0)}
                                    </div>
                                  )}
                                  <span className="text-xs font-bold text-slate-700 truncate max-w-[120px]">
                                    {authorName}
                                  </span>
                                </div>
                              </div>

                              <p className="text-[11px] font-semibold text-purple-600 mb-1">
                                {displayTime}
                              </p>

                              <p className="text-sm font-bold text-slate-800 mb-3 truncate">
                                {version.versionName || version.name || selectedItem.name} 
                                <span className="text-xs text-slate-400 font-normal ml-1">- 歷史存檔點</span>
                              </p>

                              {isEditable && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (confirm(`確定要將「${selectedItem.name}」還原到此歷史版本嗎？\n目前未儲存的變更將會遺失。`)) {
                                      handleRestoreVersion(Number(ts));
                                    }
                                  }}
                                  className="w-full py-1.5 bg-slate-50 hover:bg-purple-50 border border-slate-200 hover:border-purple-200 rounded-lg text-xs font-semibold text-slate-600 hover:text-purple-700 transition-colors"
                                >
                                  🔄 還原至此版本
                                </button>
                              )}
                            </div>
                          );
                        });
                    }

                    return (
                      <div className="h-40 flex flex-col items-center justify-center text-slate-400 text-xs border border-dashed border-slate-200 rounded-xl flex-shrink-0">
                        <span>此項目尚無任何歷史變動紀錄</span>
                        <p className="text-[10px] text-slate-400 mt-1">（每次儲存時後端將自動建立）</p>
                      </div>
                    );
                  })()}
                </div>
              </aside>
            )}

          </div>
        </div>
      </main>
      
      {isImportModalOpen && (
        <ImportSettingsModal
          currentProjectId={projectId}
          onClose={() => setIsImportModalOpen(false)}
          onSuccess={() => {
            fetchSettings(); 
          }}
        />
      )}
    </div>
  );
}