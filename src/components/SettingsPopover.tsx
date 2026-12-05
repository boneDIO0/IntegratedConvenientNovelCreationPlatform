// src/components/SettingsPopover.tsx
'use client'

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { SettingItem } from "@/types";
import { useEditorUI } from "@/contexts/EditorUIContext";
import { resolveSettingFormType } from "@/lib/setting-types";

interface SettingsPopoverProps {
  projectId?: string;
  chapterId?: string;
}

const CATEGORY_TABS = [
  { id: 'chapter', label: '🎬 本章登場' },
  { id: 'all', label: '✨ 全部' },
  { id: 'character', label: '👤 人物' },
  { id: 'faction', label: '🏛️ 組織' },
  { id: 'item', label: '⚔️ 物品' },
  { id: 'event', label: '📜 事件' },
  { id: 'location', label: '📍 地點' },
  { id: 'custom', label: '⚙️ 通用' },
];

const CATEGORY_ALLOWED_FIELDS: Record<string, string[]> = {
  character: [
    'titles', 'aliases', 'gender', 'age', 'identity',
    'faction', 'alliances', 'appearance', 'personality',
    'background', 'abilities', 'relations', 'description', 'notes'
  ],
  faction: [
    'leader', 'territory', 'headquarters', 'hierarchy',
    'goals', 'color', 'relations', 'description', 'notes'
  ],
  item: [
    'itemType', 'owner', 'rarity', 'effect',
    'resonanceEffect', 'relations', 'description', 'notes'
  ],
  location: [
    'parentId', 'climate', 'geography', 'relations', 'description', 'notes'
  ],
  event: [
    'date', 'fantasyDisplay', 'locationId', 'location', 'customLocation', 'selectedEraName',
    'participants', 'impact', 'relations', 'description', 'notes'
  ]
};

export function SettingsPopover({ projectId: propProjectId, chapterId: propChapterId }: SettingsPopoverProps) {
  const params = useParams();
  const projectId = propProjectId || (params?.novelId as string) || (params?.projectId as string);
  const chapterId = propChapterId || (params?.chapterId as string);

  const { selectedSettingItem, setSelectedSettingItem, isEditable } = useEditorUI();

  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [settings, setSettings] = useState<SettingItem[]>([]);
  
  const [activeTab, setActiveTab] = useState('chapter');
  const [searchQuery, setSearchQuery] = useState('');
  
  const [assignedIds, setAssignedIds] = useState<Set<string>>(new Set());
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const [detailItem, setDetailItem] = useState<SettingItem | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [editingContent, setEditingContent] = useState<Record<string, any>>({});
  const [isSavingField, setIsSavingField] = useState(false);

  useEffect(() => {
    if (detailItem) {
      const content = (detailItem as any).content && typeof (detailItem as any).content === 'object'
        ? (detailItem as any).content
        : detailItem;
      setEditingContent({ ...content });
    }
  }, [detailItem]);

  const fetchPopoverSettings = useCallback(async () => {
    if (!projectId) return;

    try {
      setLoading(true);
      let url = `/api/settings?projectId=${projectId}`;
      if (chapterId) url += `&chapterId=${chapterId}`;
      
      const res = await fetch(url);
      if (!res.ok) throw new Error("無法讀取設定");
      const responseData = await res.json();

      const extractItems = (obj: any): SettingItem[] => {
        if (!obj) return [];
        if (Array.isArray(obj)) {
          return obj.flatMap(item => extractItems(item));
        }
        if (typeof obj === 'object') {
          if (obj.id && (obj.name || obj.title)) {
            return [obj];
          }
          const list = obj.items || obj.entities || obj.settingItems || obj.data || obj.groups || obj.settingGroups;
          if (Array.isArray(list)) {
            return list.flatMap(item => extractItems(item));
          }
        }
        return [];
      };

      const flatItems = extractItems(responseData);
      setSettings(flatItems);

      const initialAssigned = new Set<string>();
      flatItems.forEach((item: any) => {
        const isAssignedFlag = item.isChapterAssigned || item.isAssigned;
        const hasChapterRelation = Array.isArray(item.chapters) && item.chapters.some((c: any) => {
          if (typeof c === 'string') return c === chapterId;
          return c.id === chapterId;
        });

        if (isAssignedFlag || hasChapterRelation) {
          initialAssigned.add(item.id);
        }
      });
      setAssignedIds(initialAssigned);
    } catch (err) {
      console.error("Popover 設定載入失敗:", err);
    } finally {
      setLoading(false);
    }
  }, [projectId, chapterId]);

  const handleOpenChange = (open: boolean) => {
    setIsOpen(open);
    if (open) {
      fetchPopoverSettings();
    } else {
      setDetailItem(null);
      setSearchQuery('');
    }
  };

  const handleToggleChapterAssign = async (e: React.MouseEvent, itemId: string) => {
    e.stopPropagation();
    if (!chapterId || !projectId || togglingId) return;

    const isAssigned = assignedIds.has(itemId);
    const newAssigned = new Set(assignedIds);
    
    if (isAssigned) {
      newAssigned.delete(itemId);
    } else {
      newAssigned.add(itemId);
    }
    setAssignedIds(newAssigned);
    setTogglingId(itemId);

    try {
      const res = await fetch(`/api/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          action: isAssigned ? 'disconnect_chapter' : 'connect_chapter', 
          chapterId, 
          entityId: itemId 
        }),
      });

      if (!res.ok) throw new Error("更新登場狀態失敗");
    } catch (err) {
      console.error(err);
      setAssignedIds(assignedIds);
    } finally {
      setTogglingId(null);
    }
  };

  // 🎯 名稱反查函式：僅精確比對 ID 或實體 Name
  const resolveSettingName = useCallback((val: any): string => {
    if (!val) return '';
    const str = String(val).trim();
    if (!str) return '';

    const matched = settings.find(s => s.id === str || s.name?.trim().toLowerCase() === str.toLowerCase());
    return matched ? (matched.name || (matched as any).title || str) : str;
  }, [settings]);

  const handleSaveField = async (updatedContent: Record<string, any>) => {
    if (!detailItem || isSavingField) return;

    try {
      setIsSavingField(true);
      const safeContent: Record<string, any> = { ...updatedContent };

      for (const key of Object.keys(safeContent)) {
        const rawVal = safeContent[key];
        const rawItemAny = detailItem as any;
        const originalVal = rawItemAny.content?.[key] || rawItemAny[key];

        if (key === 'relations' && typeof rawVal === 'string') {
          const lines = rawVal
            .split(/[\n,，]/)
            .map(s => s.trim())
            .filter(Boolean);

          safeContent[key] = lines.map(line => {
            const match = line.match(/(?:•\s*)?(?:\[(.*?)\])?\s*(.*)/);
            const relationType = match && match[1] ? match[1].trim() : '關聯';
            const targetName = match && match[2] ? match[2].trim() : line.trim();

            const matchedTarget = settings.find(s => 
              s.id === targetName || 
              s.name?.trim().toLowerCase() === targetName.toLowerCase()
            );

            const realTargetId = matchedTarget ? matchedTarget.id : targetName;
            const realTargetName = matchedTarget ? matchedTarget.name : targetName;

            return {
              type: relationType,
              relation: relationType,
              targetId: realTargetId,
              targetName: realTargetName,
              name: realTargetName
            };
          });
        }
        else if (Array.isArray(originalVal) && typeof rawVal === 'string') {
          safeContent[key] = rawVal
            .split(/[\n,，]/)
            .map(s => s.trim())
            .filter(Boolean);
        }

        if ((key === 'faction' || key === 'alliances') && typeof rawVal === 'string' && rawVal.trim()) {
          const inputName = rawVal.trim();
          
          let matchedFaction = settings.find(
            s => s.id === inputName || (resolveSettingFormType(s) === 'faction' && s.name.trim().toLowerCase() === inputName.toLowerCase())
          );

          if (!matchedFaction && projectId) {
            try {
              const createCatRes = await fetch('/api/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  categoryName: '組織',
                  type: 'faction',
                  projectId: projectId,
                  item: { name: inputName }
                })
              });

              if (createCatRes.ok) {
                const newFactionEntity = await createCatRes.json();
                matchedFaction = {
                  id: newFactionEntity.id,
                  name: newFactionEntity.name || inputName,
                  category: 'faction'
                } as SettingItem;
              }
            } catch (createErr) {
              console.error("背景自動建立新組織失敗:", createErr);
            }
          }

          if (matchedFaction) {
            safeContent[key] = matchedFaction.id;
          }
        }

        if (key === 'color' && typeof rawVal === 'string' && rawVal.trim()) {
          let hex = rawVal.trim();
          if (!hex.startsWith('#')) {
            hex = `#${hex}`;
          }
          const isValidHex = /^#([0-9A-F]{3}){1,2}$/i.test(hex);
          safeContent[key] = isValidHex ? hex : '#64748b';
        }
      }

      if (!isEditable) return;

      const updatedItem = {
        ...detailItem,
        content: safeContent,
        relations: safeContent.relations || (detailItem as any).relations,
      };

      const res = await fetch(`/api/settings/${detailItem.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...updatedItem,
          saveVersion: false,
          expectedUpdatedAt: (detailItem as { updatedAt?: string }).updatedAt ?? null,
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "儲存修改失敗");
      }

      const savedEntity = await res.json();
      const aligned = {
        ...updatedItem,
        updatedAt: savedEntity.updatedAt,
        content: savedEntity.content || safeContent,
      };

      setSettings(prev => prev.map(item => item.id === detailItem.id ? (aligned as any) : item));
      setDetailItem(aligned as any);

      fetchPopoverSettings();
    } catch (err) {
      console.error("即時儲存欄位出錯:", err);
      alert(err instanceof Error ? err.message : "儲存修改失敗");
    } finally {
      setIsSavingField(false);
    }
  };

  const filteredSettings = useMemo(() => {
    return settings.filter(item => {
      const query = searchQuery.toLowerCase().trim();
      const matchesQuery = !query || 
        item.name?.toLowerCase().includes(query) || 
        JSON.stringify((item as any).content || item || '').toLowerCase().includes(query);

      if (activeTab === 'chapter') {
        return matchesQuery;
      }

      const isAssigned = assignedIds.has(item.id);
      const matchesCategory = activeTab === 'all' || resolveSettingFormType(item) === activeTab;

      if (query) {
        return matchesCategory && matchesQuery;
      }

      return isAssigned && matchesCategory && matchesQuery;
    });
  }, [settings, activeTab, searchQuery, assignedIds]);

  const handleCopyText = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const ITEM_TYPE_OPTIONS = [
    { value: 'weapon', label: '常規武器' },
    { value: 'artifact', label: '古代遺物 / 聖物' },
    { value: 'consumable', label: '消耗品' },
    { value: 'skill', label: '特殊技能' },
    { value: 'custom', label: '其他 / 自訂' },
  ];

  const FIELD_LABEL_MAP: Record<string, string> = {
    description: '詳細說明',
    summary: '摘要說明',
    notes: '備註與註記',
    date: '發生時間',
    location: '發生地點',
    relations: '關聯角色 / 要素',
    participants: '參與人員',
    impact: '影響與結果',
    titles: '頭銜 / 稱號',
    aliases: '別名 / 別稱',
    age: '年齡',
    gender: '性別',
    identity: '身分',
    appearance: '外貌特徵',
    personality: '性格特點',
    background: '背景故事',
    abilities: '能力 / 技能',
    alliances: '所屬組織',
    faction: '所屬勢力',
    leader: '首領 / 領導者',
    headquarters: '據點 / 總部',
    goals: '組織目標',
    rarity: '稀有度',
    owner: '持有者',
    effect: '效果 / 功能',
    itemType: '物品類型',
    resonanceEffect: '共鳴效果 / 特殊機制',
    climate: '風土氣候設定',
    geography: '地理環境',
    color: '關係圖專屬色彩',
    hierarchy: '組織架構 / 階級',
    territory: '勢力範圍 / 領地',
    sortWeight: '時序排序權重 (越小越早)',
    parentId: '隸屬大分區',
  };

  const allLocations = useMemo(() => {
    return settings.filter(s => resolveSettingFormType(s) === 'location');
  }, [settings]);

  const renderDetailFields = (item: SettingItem) => {
    const rawContent = editingContent;
    const itemAny = item as any;
    const category = resolveSettingFormType(item);
    const allowedKeys = CATEGORY_ALLOWED_FIELDS[category];

    const rawTitles = rawContent.titles !== undefined ? rawContent.titles : (itemAny.titles || (Array.isArray(itemAny.title) ? itemAny.title : undefined));
    const realTitles = Array.isArray(rawTitles)
      ? rawTitles.map(t => String(t).trim()).filter(t => t !== '' && t !== item.name)
      : (typeof rawTitles === 'string' ? rawTitles : []);

    const merged: Record<string, any> = {
      ...itemAny,
      ...rawContent,
      titles: realTitles
    };

    const excludeKeys = [
      'id', 'projectId', 'category', 'formType', 'type', 'versions', 
      'createdAt', 'updatedAt', 'name', 'title', 'deletedAt', 
      'isChapterAssigned', 'isAssigned', 'chapters', 'content',
      'selectedEraName', 'sortWeight'
    ];

    const entries = Object.entries(merged).filter(([k, v]) => {
      if (excludeKeys.includes(k) || k === 'title') return false;
      if (allowedKeys && !allowedKeys.includes(k)) return false;
      const isBeingEdited = Object.prototype.hasOwnProperty.call(rawContent, k);
      if (!isBeingEdited) {
        if (v === undefined || v === null || v === '') return false;
        if (Array.isArray(v) && v.length === 0) return false;
      }
      return true;
    });

    if (entries.length === 0) return <p className="text-xs text-slate-400 py-4 text-center">尚無詳細內容</p>;

    return entries.map(([key, value]) => {
      const label = FIELD_LABEL_MAP[key] || (key.charAt(0).toUpperCase() + key.slice(1));
      
      let displayValue = value;

      // 🎯 1. 反查組織、陣營、地點名稱
      if (['faction', 'alliances', 'parentId', 'locationId'].includes(key) && typeof value === 'string') {
        displayValue = resolveSettingName(value);
      }

      let valStr = '';
      if (key === 'relations' && Array.isArray(displayValue)) {
        valStr = displayValue.map((r: any) => {
          if (typeof r === 'object' && r !== null) {
            const relType = r.type || r.relation || '關聯';
            const rawTarget = r.targetId || r.targetName || r.name || '';
            const target = resolveSettingName(rawTarget) || '未知目標';
            return `• [${relType}] ${target}`;
          }
          return `• ${resolveSettingName(r)}`;
        }).join('\n');
      } else if (Array.isArray(displayValue)) {
        // 🌟 修正：一般陣列（如稱號 titles、階級 hierarchy）直接轉純字串，絕不走 resolveSettingName！
        valStr = displayValue.map(v => typeof v === 'object' ? JSON.stringify(v) : String(v)).join(', ');
      } else if (typeof displayValue === 'object' && displayValue !== null) {
        valStr = JSON.stringify(displayValue);
      } else {
        valStr = String(displayValue || '');
      }

      const isMultiLine = valStr.length > 35 || valStr.includes('\n');

      return (
        <div key={key} className="bg-slate-50 border border-slate-100 rounded-xl p-2.5 space-y-1 transition-all focus-within:border-blue-300 focus-within:bg-white focus-within:shadow-sm">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-bold text-slate-500 tracking-wide">
              {label}
            </label>
            <button
              type="button"
              onClick={() => handleCopyText(valStr, key)}
              className="text-[10px] text-blue-600 hover:text-blue-700 bg-blue-50 px-2 py-0.5 rounded font-semibold transition-colors cursor-pointer"
            >
              {copiedKey === key ? "✓ 已複製" : "複製"}
            </button>
          </div>

          {key === 'color' ? (
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={valStr.startsWith('#') ? valStr : `#${valStr}`}
                onChange={(e) => {
                  const nextContent = { ...editingContent, [key]: e.target.value };
                  setEditingContent(nextContent);
                  handleSaveField(nextContent);
                }}
                className="w-7 h-7 rounded-lg border border-slate-200 cursor-pointer p-0.5 bg-white flex-shrink-0"
                title="點擊選擇顏色"
              />
              <input
                type="text"
                value={valStr}
                placeholder="#64748b"
                onChange={(e) => {
                  const nextContent = { ...editingContent, [key]: e.target.value };
                  setEditingContent(nextContent);
                }}
                onBlur={() => handleSaveField(editingContent)}
                className="flex-1 text-xs text-slate-800 bg-transparent border border-transparent hover:border-slate-200 focus:border-blue-400 focus:bg-white rounded-lg px-1.5 py-1 focus:outline-none transition-all font-mono font-medium"
              />
            </div>
          ) : key === 'itemType' ? (
            <select
              value={String(value || 'artifact')}
              onChange={(e) => {
                const nextContent = { ...editingContent, [key]: e.target.value };
                setEditingContent(nextContent);
                handleSaveField(nextContent);
              }}
              className="w-full text-xs text-slate-800 bg-white border border-slate-200 hover:border-slate-300 focus:border-blue-400 rounded-lg px-2 py-1.5 focus:outline-none transition-all font-medium cursor-pointer"
            >
              {ITEM_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          ) : key === 'parentId' ? (
            <select
              value={String(value || '')}
              onChange={(e) => {
                const nextVal = e.target.value || undefined;
                const nextContent = { ...editingContent, [key]: nextVal };
                setEditingContent(nextContent);
                handleSaveField(nextContent);
              }}
              className="w-full text-xs text-slate-800 bg-white border border-slate-200 hover:border-slate-300 focus:border-blue-400 rounded-lg px-2 py-1.5 focus:outline-none transition-all font-medium cursor-pointer"
            >
              <option value="">-- 獨立大分區 (無上級) --</option>
              {allLocations
                .filter(loc => loc.id !== item.id)
                .map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    🏰 {loc.name || loc.title}
                  </option>
                ))}
            </select>
          ) : isMultiLine ? (
            <textarea
              value={valStr}
              placeholder="請輸入內容..."
              onChange={(e) => {
                const nextContent = { ...editingContent, [key]: e.target.value };
                setEditingContent(nextContent);
              }}
              onBlur={() => handleSaveField(editingContent)}
              rows={Math.min(valStr.split('\n').length + 1, 5)}
              className="w-full text-xs text-slate-800 bg-transparent border border-transparent hover:border-slate-200 focus:border-blue-400 focus:bg-white rounded-lg p-1.5 focus:outline-none transition-all resize-y leading-relaxed"
            />
          ) : (
            <input
              type="text"
              value={valStr}
              placeholder="請輸入內容..."
              onChange={(e) => {
                const nextContent = { ...editingContent, [key]: e.target.value };
                setEditingContent(nextContent);
              }}
              onBlur={() => handleSaveField(editingContent)}
              className="w-full text-xs text-slate-800 bg-transparent border border-transparent hover:border-slate-200 focus:border-blue-400 focus:bg-white rounded-lg px-1.5 py-1 focus:outline-none transition-all font-medium"
            />
          )}
        </div>
      );
    });
  };

  return (
    <Popover open={isOpen} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex min-h-10 items-center gap-1 px-2 sm:px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-lg text-xs font-semibold shadow-sm transition-all cursor-pointer active:scale-95"
        >
          <span>◀</span>
          <span>打開設定集</span>
        </button>
      </PopoverTrigger>

      <PopoverContent align="start" collisionPadding={8} className="flex h-[520px] max-h-[var(--radix-popover-content-available-height)] w-[min(380px,calc(100vw-1rem))] flex-col overflow-hidden p-0 shadow-2xl rounded-2xl border-slate-200">
        {detailItem ? (
          <div className="flex flex-col h-full animate-in slide-in-from-right duration-200">
            <div className="p-3 border-b border-slate-100 flex items-center justify-between bg-slate-50/80">
              <button
                onClick={() => {
                  setDetailItem(null);
                  setSelectedSettingItem(null);
                }}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800 flex items-center gap-1 transition-colors cursor-pointer"
              >
                ← 返回列表
              </button>
              <span className="text-xs font-bold text-slate-400">{detailItem.category?.toUpperCase()}</span>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              <div className="border-b border-slate-100 pb-3">
                <h3 className="text-lg font-bold text-slate-900">{detailItem.name}</h3>
                {detailItem.description && (
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">{detailItem.description}</p>
                )}
              </div>
              {renderDetailFields(detailItem)}
            </div>
          </div>
        ) : (
          <div className="flex flex-col h-full animate-in slide-in-from-left duration-200">
            <div className="p-3 border-b border-slate-100 space-y-2 bg-slate-50/50">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={activeTab === 'chapter' ? "🔍 勾選本章要登場的要素..." : "🔍 搜尋登場要素..."}
                className="w-full bg-slate-100/80 hover:bg-slate-100 focus:bg-white text-slate-800 text-xs rounded-lg px-3 py-1.5 border border-transparent focus:border-blue-400 focus:outline-none transition-all placeholder:text-slate-400"
              />

              <div className="flex gap-1 overflow-x-auto no-scrollbar pb-0.5">
                {CATEGORY_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`px-2.5 py-1 text-xs rounded-md font-medium whitespace-nowrap transition-all cursor-pointer ${
                      activeTab === tab.id
                        ? 'bg-slate-900 text-white shadow-sm font-semibold'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {loading ? (
                <div className="h-full flex flex-col items-center justify-center text-slate-400 text-xs">
                  <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-slate-700 mb-2" />
                  載入設定集中...
                </div>
              ) : filteredSettings.length > 0 ? (
                filteredSettings.map((item) => {
                  const itemAny = item as any;
                  const isAssigned = assignedIds.has(item.id);
                  const desc = item.description || 
                    (itemAny.content && typeof itemAny.content === 'object' 
                      ? Object.values(itemAny.content).find(v => typeof v === 'string') 
                      : '') ||
                    '暫無詳細說明';

                  return (
                    <div
                      key={item.id}
                      onClick={() => setDetailItem(item)}
                      className="group p-2.5 rounded-xl border border-slate-100 bg-white hover:bg-blue-50/40 hover:border-blue-200 transition-all cursor-pointer flex items-center justify-between shadow-sm hover:shadow-md"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 pr-2">
                        {activeTab === 'chapter' && isEditable && (
                          <input
                            type="checkbox"
                            checked={isAssigned}
                            onChange={(e) => handleToggleChapterAssign(e as any, item.id)}
                            onClick={(e) => e.stopPropagation()}
                            className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer flex-shrink-0"
                            title={isAssigned ? "取消本章登場" : "勾選為本章登場"}
                          />
                        )}

                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className={`w-2 h-2 rounded-full flex-shrink-0 ${
                              resolveSettingFormType(item) === 'character' ? 'bg-blue-500' :
                              resolveSettingFormType(item) === 'faction' ? 'bg-orange-500' :
                              resolveSettingFormType(item) === 'location' ? 'bg-purple-500' : 'bg-emerald-500'
                            }`} />
                            
                            <h4 className="text-xs font-bold text-slate-800 truncate group-hover:text-blue-600 transition-colors">
                              {item.name}
                            </h4>
                          </div>

                          <p className="text-[11px] text-slate-400 line-clamp-1 mt-0.5 pl-3">
                            {String(desc)}
                          </p>
                        </div>
                      </div>

                      <span className="text-[11px] font-semibold text-blue-500 group-hover:translate-x-0.5 transition-transform flex-shrink-0">
                        詳情 →
                      </span>
                    </div>
                  );
                })
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-slate-400 text-xs border border-dashed border-slate-200 rounded-xl p-4 text-center">
                  {settings.length === 0 ? (
                    <>
                      <span className="font-semibold text-slate-700 text-sm mb-1">作品尚未建立任何設定集</span>
                      <p className="text-[11px] text-slate-400 mb-3">請先前往作品後台建立人物或物品設定。</p>
                    </>
                  ) : activeTab !== 'chapter' ? (
                    <>
                      <span className="font-semibold text-slate-700 text-sm mb-1">本章尚未登場任何此類別設定</span>
                      <p className="text-[11px] text-slate-400 mb-3">請切換至「🎬 本章登場」Tab 勾選需要的要素！</p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('chapter')}
                        className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-medium transition-all shadow-sm cursor-pointer active:scale-95"
                      >
                        🎬 前往勾選登場要素
                      </button>
                    </>
                  ) : (
                    <>
                      <span>找不到匹配的設定項目</span>
                      <p className="text-[10px] text-slate-400 mt-1">（請嘗試搜尋關鍵字或前往後台建立設定）</p>
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="p-2.5 border-t border-slate-100 bg-slate-50/80 flex items-center justify-between text-[11px] text-slate-500 px-3">
              <span>找不到想要的角色或設定？</span>
              {projectId && (
                <Link 
                  href={`/novel_list/${projectId}/settings`}
                  target="_blank"
                  className="text-blue-600 hover:text-blue-700 font-semibold flex items-center gap-0.5 hover:underline"
                >
                  ⚙️ 管理設定集 ↗
                </Link>
              )}
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}