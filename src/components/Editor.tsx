'use client'

import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Underline from '@tiptap/extension-underline'
import CharacterCount from '@tiptap/extension-character-count'
import { useState, useCallback, useEffect, useRef } from 'react'
import { useEditorUI } from '@/contexts/EditorUIContext'
import { useRouter } from 'next/navigation'
import AssistantChat from './AssistantChat'
import { NotesPanel } from '@/components/NotesPanel'
import { SelectionSettingsTooltip } from '@/components/SelectionSettingsTooltip'
import { SettingItem } from '@/types'
import 'katex/dist/katex.min.css'
import { MathExtension } from '@aarkue/tiptap-math-extension'
import { Eye, EyeOff, Lightbulb, ExternalLink, Download, ChevronDown, X, AlertTriangle, Copy, Check, Archive } from 'lucide-react'
import { useSession } from 'next-auth/react'
import { SettingsPopover } from '@/components/SettingsPopover'
import { cn } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { isSameRevision } from '@/lib/optimistic-lock'

interface EditorProps {
  novelId: string;
  chapterId: string;
  initialTitle: string;
  initialContent: any;
  initialUpdatedAt?: string | null;
  isEditable?: boolean;
  initialStatus?: string;
}

interface ConflictState {
  authorName: string;
  latestUpdatedAt: string | null;
  message: string;
}

const EXPORT_FORMATS = [
  { format: 'txt', label: '純文字 (TXT)' },
  { format: 'docx', label: 'Word (DOCX)' },
] as const;

// 🌟 各分類專屬白名單欄位定義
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
    'date', 'location', 'customLocation', 'selectedEraName',
    'participants', 'impact', 'relations', 'description', 'notes'
  ]
};

export default function Editor({ novelId, chapterId, initialTitle, initialContent, initialUpdatedAt = null, isEditable = true, initialStatus = 'DRAFT' }: EditorProps) {
  const router = useRouter()
  const [isSaving, setIsSaving] = useState(false)
  const [, setTick] = useState(0)
  const forceUpdate = useCallback(() => setTick(tick => tick + 1), [])
  const [saveStatus, setSaveStatus] = useState('已儲存')
  const [chapterStatus, setChapterStatus] = useState(initialStatus)
  const [isOnline, setIsOnline] = useState(true)
  const { data: session } = useSession();
  const [conflictState, setConflictState] = useState<ConflictState | null>(null);
  const [isResolvingConflict, setIsResolvingConflict] = useState(false);
  const [copiedLocalText, setCopiedLocalText] = useState(false);
  const baseUpdatedAtRef = useRef<string | null>(initialUpdatedAt);
  const isDirtyRef = useRef<boolean>(false);
  const localEditSeqRef = useRef<number>(0);
  const lastUnloadSavedSeqRef = useRef<number>(-1);
  const isSyncingRef = useRef<boolean>(false);
  const conflictRef = useRef<ConflictState | null>(null);
  const autoSyncTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [isNotesOpen, setIsNotesOpen] = useState<boolean | null>(null);
  const [isToolsOpen, setIsToolsOpen] = useState(false);
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  const [allSettings, setAllSettings] = useState<SettingItem[]>([]);
  const editorContainerRef = useRef<HTMLDivElement>(null);

  const updateConflictState = useCallback((next: ConflictState | null) => {
    conflictRef.current = next;
    setConflictState(next);
  }, []);

  const {
    latestRestoredContent,
    setLatestRestoredContent,
    latestRestoredUpdatedAt,
    setLatestRestoredUpdatedAt,
    fetchVersions,
    previewVersion,
    setPreviewVersion,
    selectedSettingItem,
    setSelectedSettingItem,
    openSettingDetail
  } = useEditorUI()

  // 載入設定集資料
  useEffect(() => {
    if (!novelId) return;
    const fetchSettings = async () => {
      try {
        const res = await fetch(`/api/settings?projectId=${novelId}`);
        if (!res.ok) return;
        const data = await res.json();
        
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

        const flatList = extractItems(data);
        setAllSettings(flatList);
      } catch (err) {
        console.error("載入設定集供編輯器反查失敗:", err);
      }
    };
    fetchSettings();
  }, [novelId]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setIsExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const draftBackupRef = useRef<{ title: string; content: any } | null>(null)
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const LOCAL_STORAGE_KEY = `editor_draft_${novelId}_${chapterId}`

  const editor = useEditor({
    extensions: [StarterKit, Underline, CharacterCount, MathExtension.configure({ evaluation: false })],
    immediatelyRender: false,
    editable: isEditable,
    content: initialContent || '<p>開始撰寫你的偉大故事...</p>',
    editorProps: {
      attributes: {
        class: 'prose max-w-none focus:outline-none min-h-[55dvh] text-base [overflow-wrap:anywhere] md:min-h-[800px] md:text-[20px] leading-relaxed',
      },
    },
    onTransaction: () => {
      forceUpdate()
    },
    onUpdate: ({ editor }) => {
      if (previewVersion) return;

      isDirtyRef.current = true
      localEditSeqRef.current += 1
      setSaveStatus(conflictRef.current ? '⚠️ 版本衝突（本地編輯已暫存，暫停自動存檔）' : '編輯中...')

      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current)

      typingTimeoutRef.current = setTimeout(() => {
        const content = editor.getJSON()
        const titleInput = document.getElementById('doc-title') as HTMLInputElement
        const currentTitle = titleInput ? titleInput.value : initialTitle

        localStorage.setItem(
          LOCAL_STORAGE_KEY,
          JSON.stringify({
            title: currentTitle,
            content,
            baseUpdatedAt: baseUpdatedAtRef.current,
            savedAt: Date.now(),
          })
        )
        if (conflictRef.current) {
          setSaveStatus('⚠️ 版本衝突（本機已暫存，未自動覆蓋）')
        } else {
          setSaveStatus(navigator.onLine ? '本機已暫存' : '⚠️ 離線中 (內容已暫存本機)')
        }
      }, 3000)
    }
  })

  // 靜默套用遠端最新章節（不觸發 onUpdate，不會誤標記為本地未存修改）
  const applyRemoteChapterSilently = useCallback(
    (
      data: {
        title?: string;
        content?: unknown;
        status?: string;
        updatedAt?: string | null;
      },
      statusText: string,
      resetToSavedAfterMs?: number
    ) => {
      if (!editor) return;

      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = null;
      }

      const isEmptyContent =
        !data.content ||
        (typeof data.content === 'object' && Object.keys(data.content as Record<string, unknown>).length === 0);
      editor.commands.setContent(
        (isEmptyContent ? '<p>開始你的創作...</p>' : data.content) as Parameters<typeof editor.commands.setContent>[0],
        { emitUpdate: false }
      );

      const titleInput = document.getElementById('doc-title') as HTMLInputElement | null;
      if (titleInput && typeof data.title === 'string') {
        titleInput.value = data.title;
      }

      if (data.status) {
        setChapterStatus(data.status);
      }

      if (data.updatedAt) {
        baseUpdatedAtRef.current = String(data.updatedAt);
      }

      isDirtyRef.current = false;
      localStorage.removeItem(LOCAL_STORAGE_KEY);
      updateConflictState(null);
      setSaveStatus(statusText);

      if (autoSyncTimerRef.current) {
        clearTimeout(autoSyncTimerRef.current);
        autoSyncTimerRef.current = null;
      }
      if (resetToSavedAfterMs) {
        autoSyncTimerRef.current = setTimeout(() => {
          if (!isDirtyRef.current && !conflictRef.current) {
            setSaveStatus('● 已儲存');
          }
        }, resetToSavedAfterMs);
      }
    },
    [editor, LOCAL_STORAGE_KEY, updateConflictState]
  );

  // 統一序列化存檔通道：強制帶上 expectedUpdatedAt 樂觀鎖並處理 409 Conflict
  const saveToServer = useCallback(
    async (options: {
      title: string;
      content: unknown;
      status: string;
      saveVersion: boolean;
      commitMsg?: string;
      name?: string | null;
      isAutoSave?: boolean;
      forceOverwrite?: boolean;
      expectedUpdatedAt?: string | null;
      interactive?: boolean;
    }): Promise<{ ok: boolean; conflict: boolean }> => {
      if (isSyncingRef.current) {
        return { ok: false, conflict: false };
      }

      if (!options.forceOverwrite && conflictRef.current) {
        return { ok: false, conflict: true };
      }

      isSyncingRef.current = true;
      if (options.interactive) {
        setIsSaving(true);
      }

      const editSeqAtStart = localEditSeqRef.current;
      const expectedRevision =
        options.expectedUpdatedAt !== undefined
          ? options.expectedUpdatedAt
          : baseUpdatedAtRef.current;

      try {
        const res = await fetch(`/api/projects/${novelId}/chapters/${chapterId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: options.title,
            content: options.content,
            saveVersion: options.saveVersion,
            commitMsg: options.commitMsg,
            status: options.status,
            name: options.name ?? null,
            isAutoSave: Boolean(options.isAutoSave),
            expectedUpdatedAt: expectedRevision,
            forceOverwrite: Boolean(options.forceOverwrite),
          }),
        });

        if (res.status === 409) {
          const conflictData = await res.json().catch(() => ({}));
          const latest = conflictData.latestChapter;
          updateConflictState({
            authorName: latest?.lastAuthorName || '其他協作者或分頁',
            latestUpdatedAt: latest?.updatedAt ? String(latest.updatedAt) : null,
            message:
              conflictData.error ||
              '此章節已被其他協作者或分頁更新，已取消本次存檔以避免覆蓋。',
          });
          setSaveStatus('⚠️ 偵測到版本衝突（已暫停自動存檔）');
          void fetchVersions(novelId, chapterId);
          return { ok: false, conflict: true };
        }

        if (!res.ok) {
          throw new Error('儲存失敗');
        }

        const savedChapter = await res.json();
        if (savedChapter?.updatedAt) {
          baseUpdatedAtRef.current = String(savedChapter.updatedAt);
        }

        updateConflictState(null);
        setChapterStatus(options.status);

        // 若送出請求期間使用者沒有繼續輸入新字，才清除髒狀態與本機暫存
        if (localEditSeqRef.current === editSeqAtStart) {
          isDirtyRef.current = false;
          localStorage.removeItem(LOCAL_STORAGE_KEY);
        }

        return { ok: true, conflict: false };
      } finally {
        isSyncingRef.current = false;
        if (options.interactive) {
          setIsSaving(false);
        }
      }
    },
    [novelId, chapterId, LOCAL_STORAGE_KEY, updateConflictState, fetchVersions]
  );

  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      if (autoSyncTimerRef.current) clearTimeout(autoSyncTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!editor) return

    const titleInput = document.getElementById('doc-title') as HTMLInputElement

    if (previewVersion) {
      if (!draftBackupRef.current) {
        draftBackupRef.current = {
          title: titleInput ? titleInput.value : initialTitle,
          content: editor.getJSON()
        }
      }

      editor.commands.setContent(previewVersion.content || {}, { emitUpdate: false })
      editor.setEditable(false)

    } else {
      if (draftBackupRef.current) {
        editor.commands.setContent(draftBackupRef.current.content, { emitUpdate: false })
        if (titleInput) {
          titleInput.value = draftBackupRef.current.title
        }
        draftBackupRef.current = null
      }

      editor.setEditable(isEditable)
    }
  }, [previewVersion, editor, isEditable, initialTitle])

  // 每 3 分鐘背景自動存檔（帶樂觀鎖；發生衝突時自動暫停）
  useEffect(() => {
    if (!isEditable || previewVersion) return;

    const autoSaveInterval = setInterval(async () => {
      if (!navigator.onLine || isSyncingRef.current || conflictRef.current || !editor) return;
      if (!isDirtyRef.current) return;

      const draftData = localStorage.getItem(LOCAL_STORAGE_KEY);
      const titleInput = document.getElementById('doc-title') as HTMLInputElement | null;
      let payloadTitle = titleInput ? titleInput.value : initialTitle;
      let payloadContent = editor.getJSON();
      let payloadBaseUpdatedAt = baseUpdatedAtRef.current;

      if (draftData) {
        try {
          const parsed = JSON.parse(draftData);
          payloadTitle = parsed.title ?? payloadTitle;
          payloadContent = parsed.content ?? payloadContent;
          if (parsed.baseUpdatedAt) {
            payloadBaseUpdatedAt = parsed.baseUpdatedAt;
          }
        } catch {
          // 忽略壞掉的暫存格式，改用編輯器即時內容
        }
      }

      try {
        setSaveStatus('自動儲存中...');
        const result = await saveToServer({
          title: payloadTitle,
          content: payloadContent,
          status: chapterStatus,
          saveVersion: false,
          isAutoSave: true,
          expectedUpdatedAt: payloadBaseUpdatedAt,
        });

        if (result.ok) {
          setSaveStatus(isDirtyRef.current ? '編輯中...' : '● 已儲存');
        }
      } catch (error) {
        console.error('自動存檔失敗', error);
        setSaveStatus('⚠️ 自動存檔失敗');
      }
    }, 3 * 60 * 1000);

    return () => clearInterval(autoSaveInterval);
  }, [editor, initialTitle, chapterStatus, isEditable, LOCAL_STORAGE_KEY, previewVersion, saveToServer])

  // 離開頁面安全存檔：帶樂觀鎖、衝突時不覆蓋、且避免 visibilitychange + beforeunload 重複送出
  useEffect(() => {
    if (!isEditable || previewVersion || !editor) return;

    const handleLeaveSave = () => {
      if (!navigator.onLine) return;
      if (!isDirtyRef.current || conflictRef.current || isSyncingRef.current) return;
      if (localEditSeqRef.current === lastUnloadSavedSeqRef.current) return;

      lastUnloadSavedSeqRef.current = localEditSeqRef.current;

      const titleInput = document.getElementById('doc-title') as HTMLInputElement | null;
      const currentTitle = titleInput ? titleInput.value : initialTitle;
      const currentContent = editor.getJSON();

      void fetch(`/api/projects/${novelId}/chapters/${chapterId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: currentTitle,
          content: currentContent,
          saveVersion: true,
          commitMsg: '系統自動存檔 (離開網頁)',
          status: chapterStatus,
          isAutoSave: true,
          expectedUpdatedAt: baseUpdatedAtRef.current,
        }),
        keepalive: true,
      });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        handleLeaveSave();
      }
    };

    window.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', handleLeaveSave);

    return () => {
      window.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('beforeunload', handleLeaveSave);
    };
  }, [editor, novelId, chapterId, initialTitle, chapterStatus, isEditable, previewVersion]);

  // 網路斷線與恢復連線同步（同樣走樂觀鎖，避免離線舊稿覆蓋遠端新版）
  useEffect(() => {
    if (typeof window === 'undefined' || !isEditable) return;

    setIsOnline(navigator.onLine);

    const handleOffline = () => {
      setIsOnline(false);
      setSaveStatus('⚠️ 網路已斷線 (內容已安全暫存本機)');
    };

    const handleOnline = async () => {
      setIsOnline(true);

      if (conflictRef.current) {
        setSaveStatus('⚠️ 網路已恢復，請先處理版本衝突');
        return;
      }

      const draftData = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (draftData && isDirtyRef.current) {
        setSaveStatus('🔄 恢復連線，同步進度中...');
        try {
          const parsed = JSON.parse(draftData);
          const result = await saveToServer({
            title: parsed.title,
            content: parsed.content,
            status: chapterStatus,
            saveVersion: false,
            isAutoSave: true,
            expectedUpdatedAt: parsed.baseUpdatedAt ?? baseUpdatedAtRef.current,
          });

          if (result.ok) {
            setSaveStatus('✅ 已恢復連線並同步完成');
            setTimeout(() => {
              if (!isDirtyRef.current && !conflictRef.current) {
                setSaveStatus('● 已儲存');
              }
            }, 3000);
          }
        } catch {
          setSaveStatus('⚠️ 同步失敗，請重試');
        }
      } else {
        setSaveStatus('● 已儲存');
      }
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [chapterStatus, isEditable, LOCAL_STORAGE_KEY, saveToServer]);

  // 輕量版本輪詢（每 15 秒）：沒衝突（無未存修改）自動靜默同步，有未存修改則暫停自動存檔並提示衝突
  useEffect(() => {
    if (previewVersion || !editor) return;

    let cancelled = false;

    const checkRemoteRevision = async () => {
      if (cancelled || !navigator.onLine || isSyncingRef.current) return;

      try {
        const metaRes = await fetch(
          `/api/projects/${novelId}/chapters/${chapterId}?metaOnly=1`,
          { cache: 'no-store' }
        );
        if (!metaRes.ok || cancelled) return;

        const meta = await metaRes.json();
        const remoteUpdatedAt = meta?.updatedAt ? String(meta.updatedAt) : null;
        if (!remoteUpdatedAt) return;

        if (!baseUpdatedAtRef.current) {
          baseUpdatedAtRef.current = remoteUpdatedAt;
          return;
        }

        if (isSameRevision(remoteUpdatedAt, baseUpdatedAtRef.current)) {
          return;
        }

        // 避免重複對同一個已提示的遠端版本重複彈窗
        if (
          conflictRef.current?.latestUpdatedAt &&
          isSameRevision(conflictRef.current.latestUpdatedAt, remoteUpdatedAt)
        ) {
          return;
        }

        const remoteAuthorName =
          meta.lastAuthorId && session?.user?.id && meta.lastAuthorId === session.user.id
            ? '你的另一個分頁'
            : meta.lastAuthorName || '其他協作者';

        // 情況 A：目前沒有本地未存修改 -> 無衝突，直接靜默自動同步最新進度！
        if (!isDirtyRef.current && !conflictRef.current) {
          const fullRes = await fetch(`/api/projects/${novelId}/chapters/${chapterId}`, {
            cache: 'no-store',
          });
          if (!fullRes.ok || cancelled) return;
          const fullChapter = await fullRes.json();

          // 再次確認抓取期間使用者沒有開始打字，確保絕不覆蓋剛輸入的文字
          if (!isDirtyRef.current && !isSyncingRef.current && !conflictRef.current) {
            applyRemoteChapterSilently(
              fullChapter,
              `🔄 已自動同步 ${remoteAuthorName} 的最新進度`,
              4000
            );
            void fetchVersions(novelId, chapterId);
            return;
          }
        }

        // 情況 B：本地已有未存修改 -> 立即暫停自動存檔並顯示衝突處理列
        updateConflictState({
          authorName: remoteAuthorName,
          latestUpdatedAt: remoteUpdatedAt,
          message: `${remoteAuthorName} 已更新此章節內容。為避免覆蓋彼此進度，已暫停自動存檔。`,
        });
        setSaveStatus('⚠️ 偵測到遠端更新（已暫停自動存檔）');
        void fetchVersions(novelId, chapterId);
      } catch (err) {
        console.error('輪詢章節版本失敗:', err);
      }
    };

    const pollingInterval = setInterval(() => {
      void checkRemoteRevision();
    }, 15 * 1000);

    return () => {
      cancelled = true;
      clearInterval(pollingInterval);
    };
  }, [
    editor,
    previewVersion,
    novelId,
    chapterId,
    session?.user?.id,
    applyRemoteChapterSilently,
    updateConflictState,
    fetchVersions,
  ]);

  // 衝突處理 1：將我的修改先安全備份為歷史快照（Checkpoint），再載入遠端最新版本
  const handleBackupAndLoadLatest = async () => {
    if (!editor || isResolvingConflict) return;
    setIsResolvingConflict(true);

    try {
      const titleInput = document.getElementById('doc-title') as HTMLInputElement | null;
      const currentTitle = titleInput ? titleInput.value : initialTitle;

      const backupRes = await fetch(`/api/projects/${novelId}/chapters/${chapterId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: currentTitle,
          content: editor.getJSON(),
          saveConflictSnapshotOnly: true,
          name: `衝突保留草稿 (${new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })})`,
          commitMsg: `${currentTitle || '未命名章節'} - 衝突前保留的本地版本`,
        }),
      });

      if (!backupRes.ok) {
        throw new Error('備份衝突草稿失敗');
      }

      const latestRes = await fetch(`/api/projects/${novelId}/chapters/${chapterId}`, {
        cache: 'no-store',
      });
      if (!latestRes.ok) {
        throw new Error('讀取最新版本失敗');
      }

      const latestChapter = await latestRes.json();
      applyRemoteChapterSilently(latestChapter, '● 已備份草稿至版本歷史並載入最新版', 4000);
      await fetchVersions(novelId, chapterId);
    } catch (error) {
      console.error('備份並載入最新版本失敗:', error);
      alert('處理失敗，請檢查網路狀態（您的文字仍完整保留在編輯器中）');
    } finally {
      setIsResolvingConflict(false);
    }
  };

  // 衝突處理 2：放棄本地未存修改，直接載入遠端最新版本
  const handleLoadExternalUpdate = async () => {
    if (!editor || isResolvingConflict) return;
    if (!confirm('載入最新版本將會取代您畫面上尚未存檔的內容，確定要載入嗎？\n（若想保留目前文字，可改點「備份草稿並載入新版」）')) {
      return;
    }

    setIsResolvingConflict(true);
    try {
      const res = await fetch(`/api/projects/${novelId}/chapters/${chapterId}`, {
        cache: 'no-store',
      });
      if (res.ok) {
        const data = await res.json();
        applyRemoteChapterSilently(data, '● 已載入最新進度', 3000);
        await fetchVersions(novelId, chapterId);
      } else {
        alert('載入失敗，請稍後再試');
      }
    } catch (error) {
      console.error('載入最新進度失敗', error);
      alert('載入失敗，請檢查網路狀態');
    } finally {
      setIsResolvingConflict(false);
    }
  };

  // 衝突處理 3：複製目前編輯器文字以便手動合併
  const handleCopyLocalText = async () => {
    if (!editor) return;
    try {
      await navigator.clipboard.writeText(editor.getText());
      setCopiedLocalText(true);
      setTimeout(() => setCopiedLocalText(false), 2000);
    } catch {
      alert('無法自動複製，請手動全選文字複製。');
    }
  };

  // 衝突處理 4：明確確認後以本地內容覆蓋遠端最新版本
  const handleForceOverwrite = async () => {
    if (!editor || isResolvingConflict) return;
    if (
      !confirm(
        '確定要以你目前的內容覆蓋遠端最新版本嗎？\n（建議先確認對方修改內容，或先使用「備份草稿並載入新版」）'
      )
    ) {
      return;
    }

    setIsResolvingConflict(true);
    setSaveStatus('覆蓋儲存中...');

    try {
      const titleInput = document.getElementById('doc-title') as HTMLInputElement | null;
      const currentTitle = titleInput ? titleInput.value : initialTitle;
      const result = await saveToServer({
        title: currentTitle,
        content: editor.getJSON(),
        status: chapterStatus,
        saveVersion: true,
        commitMsg: `${currentTitle || '未命名章節'} - 衝突覆蓋存檔`,
        name: '衝突覆蓋版本',
        isAutoSave: false,
        forceOverwrite: true,
        interactive: true,
      });

      if (result.ok) {
        setSaveStatus('● 已覆蓋並儲存');
        await fetchVersions(novelId, chapterId);
      }
    } catch (error) {
      console.error('強制覆蓋失敗:', error);
      setSaveStatus('❌ 儲存失敗');
    } finally {
      setIsResolvingConflict(false);
    }
  };

  useEffect(() => {
    if (editor && latestRestoredContent) {
      editor.commands.setContent(latestRestoredContent, { emitUpdate: false })
      draftBackupRef.current = null
      setPreviewVersion(null)
      editor.setEditable(isEditable)
      if (latestRestoredUpdatedAt) {
        baseUpdatedAtRef.current = latestRestoredUpdatedAt
      }
      isDirtyRef.current = false
      localStorage.removeItem(LOCAL_STORAGE_KEY)
      updateConflictState(null)
      setLatestRestoredContent(null)
      setLatestRestoredUpdatedAt(null)
      setSaveStatus('● 已還原版本並儲存')
    }
  }, [
    latestRestoredContent,
    latestRestoredUpdatedAt,
    editor,
    setLatestRestoredContent,
    setLatestRestoredUpdatedAt,
    isEditable,
    setPreviewVersion,
    LOCAL_STORAGE_KEY,
    updateConflictState,
  ])

  const handleSave = useCallback(async (newStatus?: string) => {
    if (!isEditable || !editor || isSaving || isSyncingRef.current || previewVersion) return

    if (!navigator.onLine) {
      alert('目前處於離線狀態，請等網路恢復後再儲存喔！\n（別擔心，您的進度已安全暫存在瀏覽器中）');
      return;
    }

    if (conflictRef.current) {
      alert('目前偵測到版本衝突，請使用上方衝突提示列的按鈕處理（建議點選「備份草稿並載入新版」，避免覆蓋協作者的進度）。');
      return;
    }

    const titleInput = document.getElementById('doc-title') as HTMLInputElement
    const currentTitle = titleInput ? titleInput.value : initialTitle
    const currentContent = editor.getJSON()

    const targetStatus = typeof newStatus === 'string' ? newStatus : chapterStatus

    let versionName = null;
    if (!newStatus) {
      const userInput = window.prompt(
          "請為這次的存檔命名 (選填)：\n例如：第一章初稿、重寫戰鬥場景", 
          ""
      );

      if (userInput === null) return; 

      if (userInput.trim() !== "") {
          versionName = userInput.trim();
      }
    }

    setSaveStatus('儲存中...')

    try {
      const result = await saveToServer({
        title: currentTitle,
        content: currentContent,
        status: targetStatus,
        saveVersion: true,
        commitMsg: `${currentTitle || '未命名章節'} - 手動存檔點`,
        name: versionName,
        isAutoSave: false,
        interactive: true,
      })

      if (result.ok) {
        setSaveStatus('● 已儲存')
        await fetchVersions(novelId, chapterId)
      }
    } catch (error) {
      console.error(error)
      setSaveStatus('❌ 儲存失敗')
    }
  }, [editor, isSaving, novelId, chapterId, initialTitle, fetchVersions, chapterStatus, previewVersion, saveToServer])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        handleSave();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleSave]);

  if (!editor) return null

  const handleToggle = (type: string) => {
    if (type === 'bold') editor.chain().focus().toggleBold().run()
    if (type === 'italic') editor.chain().focus().toggleItalic().run()
    if (type === 'underline') editor.chain().focus().toggleUnderline().run()
  }

  const getButtonClass = (type: string) => {
    const isActive = editor.isActive(type)
    return `size-10 lg:size-8 flex items-center justify-center rounded text-lg transition-all active:scale-90 ${
      isActive
        ? 'bg-gray-300 text-blue-600 shadow-[inset_0_2px_4px_rgba(0,0,0,0.15)] ring-1 ring-gray-400/30'
        : 'bg-transparent text-gray-500 hover:bg-gray-100'
    }`
  }

  const getStatusColor = () => {
    if (saveStatus.includes('衝突') || saveStatus.includes('斷線') || saveStatus.includes('離線') || saveStatus.includes('失敗')) return 'text-red-500 font-bold';
    if (saveStatus.includes('本機已暫存')) return 'text-blue-500 font-medium';
    if (saveStatus.includes('同步') || saveStatus.includes('連線')) return 'text-purple-600 font-bold';
    if (saveStatus.includes('已儲存') || saveStatus.includes('已載入') || saveStatus.includes('已還原') || saveStatus.includes('已備份')) return 'text-emerald-600 font-medium';
    return 'text-amber-500 font-medium';
  };

  const canEditChapter = isEditable && !previewVersion;
  const saveDisabled = editor.isEmpty || isSaving || !isOnline;
  const publishAction = canEditChapter && (
    <button
      type="button"
      onClick={() => {
        setIsToolsOpen(false);
        void handleSave(chapterStatus === 'PUBLISHED' ? 'HIDDEN' : 'PUBLISHED');
      }}
      disabled={saveDisabled}
      className={`min-h-10 grow whitespace-nowrap lg:grow-0 px-2.5 sm:px-4 py-2 rounded-lg font-semibold transition-all shadow-sm text-sm disabled:opacity-50 disabled:cursor-not-allowed border cursor-pointer ${
        chapterStatus === 'PUBLISHED'
          ? 'bg-white text-red-500 border-red-200 hover:bg-red-50'
          : 'bg-emerald-500 text-white border-transparent hover:bg-emerald-600'
      }`}
    >
      {isSaving ? '處理中...' : (chapterStatus === 'PUBLISHED' ? '隱藏此章節' : '公開發布')}
    </button>
  );
  const saveDraftAction = canEditChapter && (
    <button
      type="button"
      onClick={() => {
        setIsToolsOpen(false);
        void handleSave();
      }}
      disabled={saveDisabled}
      className="min-h-10 whitespace-nowrap px-3 sm:px-5 py-2 rounded-lg font-semibold transition-all shadow-sm text-sm disabled:opacity-50 disabled:cursor-not-allowed bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
    >
      {isSaving ? '處理中...' : (
        <>
          <span className="sm:hidden">存檔</span>
          <span className="hidden sm:inline">儲存草稿</span>
        </>
      )}
    </button>
  );
  const saveActions = canEditChapter && (
    <>
      {publishAction}
      {saveDraftAction}
    </>
  );
  const formatActions = (
    <>
      <button type="button" onClick={() => handleToggle('bold')} className={getButtonClass('bold')} aria-label="粗體" aria-pressed={editor.isActive('bold')} title="粗體 (Ctrl+B)">B</button>
      <button type="button" onClick={() => handleToggle('italic')} className={getButtonClass('italic')} aria-label="斜體" aria-pressed={editor.isActive('italic')} title="斜體 (Ctrl+I)">
        <span className="italic font-serif text-xl">I</span>
      </button>
      <button type="button" onClick={() => handleToggle('underline')} className={getButtonClass('underline')} aria-label="底線" aria-pressed={editor.isActive('underline')} title="底線 (Ctrl+U)">
        <span className="underline underline-offset-4">U</span>
      </button>
    </>
  );

  return (
    <div className="flex flex-col w-full h-full bg-[#f8f9fa] overflow-hidden relative">

      {/* 歷史版本預覽 Banner 提示條 */}
      {previewVersion && (
        <div className="bg-purple-600 text-white px-3 sm:px-6 py-2.5 flex flex-wrap gap-2 items-center justify-between text-sm shadow-md z-40 animate-in slide-in-from-top duration-200 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold bg-purple-700 border border-purple-400/30 px-2 py-0.5 rounded text-xs flex items-center gap-1">
              <Eye className="w-3.5 h-3.5" /> 歷史版本預覽中
            </span>
            <span className="text-purple-100">
              儲存時間：{new Date(previewVersion.createdAt).toLocaleString()} （{previewVersion.commitMsg || '手動存檔'}）
            </span>
          </div>

          <button
            onClick={() => setPreviewVersion(null)}
            className="flex items-center gap-1.5 bg-white text-purple-700 hover:bg-purple-50 font-medium px-3 py-1 rounded-lg text-xs transition-colors shadow-sm cursor-pointer"
          >
            <EyeOff className="w-3.5 h-3.5" />
            退出預覽
          </button>
        </div>
      )}

      {/* 樂觀鎖版本衝突處理 Banner */}
      {conflictState && !previewVersion && (
        <div className="bg-amber-50 text-amber-950 px-3 sm:px-6 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 text-sm shadow-md z-40 border-b border-amber-300 animate-in slide-in-from-top duration-300 shrink-0">
          <div className="flex items-start gap-2 font-medium min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="font-bold text-amber-900">
                偵測到版本衝突：{conflictState.authorName} 已更新此章節
              </p>
              <p className="text-xs text-amber-800/90 mt-0.5">
                {conflictState.message} 您的文字仍安全保留在畫面上。
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleBackupAndLoadLatest}
              disabled={isResolvingConflict}
              className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-3 py-1.5 rounded-lg transition-colors shadow-sm text-xs disabled:opacity-50 cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5" />
              {isResolvingConflict ? '處理中...' : '備份我的草稿並載入新版'}
            </button>
            <button
              type="button"
              onClick={handleCopyLocalText}
              disabled={isResolvingConflict}
              className="flex items-center gap-1 bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 font-semibold px-2.5 py-1.5 rounded-lg transition-colors text-xs disabled:opacity-50 cursor-pointer"
            >
              {copiedLocalText ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedLocalText ? '已複製' : '複製我的文字'}
            </button>
            <button
              type="button"
              onClick={handleLoadExternalUpdate}
              disabled={isResolvingConflict}
              className="bg-amber-500 hover:bg-amber-600 text-white font-bold px-2.5 py-1.5 rounded-lg transition-colors shadow-sm text-xs disabled:opacity-50 cursor-pointer"
            >
              直接載入新版
            </button>
            <button
              type="button"
              onClick={handleForceOverwrite}
              disabled={isResolvingConflict}
              className="text-red-700 hover:bg-red-50 border border-red-200 bg-white font-semibold px-2.5 py-1.5 rounded-lg transition-colors text-xs disabled:opacity-50 cursor-pointer"
            >
              以我的覆蓋遠端
            </button>
          </div>
        </div>
      )}

      {/* 頂部工具列 */}
      <div className="w-full flex flex-col bg-white border-b border-gray-200 shadow-sm z-30 shrink-0">
        <div className="flex lg:flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-6 xl:flex-nowrap xl:py-3">
          <div className="flex min-w-0 flex-1 lg:basis-full items-start gap-2 xl:basis-auto xl:items-center xl:gap-4">

            {!previewVersion && (
              <button
                type="button"
                onClick={() => setIsNotesOpen(!isNotesOpen)}
                className={`hidden lg:flex items-center justify-center size-10 shrink-0 rounded-lg transition-all border cursor-pointer ${
                  isNotesOpen 
                    ? 'bg-amber-100 border-amber-200 text-amber-700 shadow-inner' 
                    : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-amber-500'
                }`}
                aria-label="靈感記事板"
                aria-expanded={Boolean(isNotesOpen)}
                title="開關靈感記事板"
              >
                <Lightbulb size={18} className={isNotesOpen ? "fill-amber-200" : ""} />
              </button>
            )}

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {(!isEditable || previewVersion) && (
                  <span className={`px-2 py-0.5 rounded text-xs font-bold border shadow-sm flex items-center gap-1 select-none ${
                    previewVersion
                      ? 'bg-purple-100 text-purple-700 border-purple-200'
                      : 'bg-slate-100 text-slate-500 border-slate-200'
                  }`}>
                    🔒 {previewVersion ? '預覽唯讀中' : '唯讀模式'}
                  </span>
                )}

                <input
                  id="doc-title"
                  aria-label="章節標題"
                  type="text"
                  defaultValue={initialTitle}
                  disabled={!isEditable || !!previewVersion}
                  onChange={() => {
                    if (previewVersion) return;
                    isDirtyRef.current = true;
                    localEditSeqRef.current += 1;
                    setSaveStatus(conflictRef.current ? '⚠️ 版本衝突（本地編輯已暫存，暫停自動存檔）' : '編輯中...');
                    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
                    typingTimeoutRef.current = setTimeout(() => {
                      if (editor) {
                        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify({
                          title: (document.getElementById('doc-title') as HTMLInputElement).value,
                          content: editor.getJSON(),
                          baseUpdatedAt: baseUpdatedAtRef.current,
                          savedAt: Date.now(),
                        }));
                        if (conflictRef.current) {
                          setSaveStatus('⚠️ 版本衝突（本機已暫存，未自動覆蓋）');
                        } else {
                          setSaveStatus(navigator.onLine ? '本機已暫存' : '⚠️ 離線中 (內容已暫存本機)');
                        }
                      }
                    }, 3000);
                  }}
                  autoComplete="off"
                  className={`text-left text-lg font-semibold text-gray-800 border-b bg-transparent px-2 py-0.5 transition-all min-w-0 w-full xl:w-52 focus:outline-none
                    ${isEditable && !previewVersion ? 'border-transparent hover:border-gray-300 focus:border-blue-500' : 'border-transparent opacity-80 cursor-default'}
                  `}
                />
                <div className="flex flex-wrap items-center gap-2 px-2">
                  {isEditable && !previewVersion && (
                    <span className={`text-xs transition-colors ${getStatusColor()}`}>
                      {saveStatus}
                    </span>
                  )}
                  
                  {/* 字數統計 */}
                  <span className="text-xs font-semibold text-slate-500 bg-slate-100/80 px-2.5 py-1 rounded-md border border-slate-200 shadow-sm select-none flex items-center gap-1.5">
                    {editor.storage.characterCount.characters()} 字
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 lg:hidden">
            {saveDraftAction}
            <Popover open={isToolsOpen} onOpenChange={setIsToolsOpen}>
              <PopoverTrigger asChild>
                <button type="button" aria-label="章節工具" className="flex min-h-10 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
                  <span>工具</span>
                  <ChevronDown size={16} aria-hidden="true" className={cn('transition-transform', isToolsOpen && 'rotate-180')} />
                </button>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                collisionPadding={8}
                aria-label="章節工具"
                className="w-[min(21rem,calc(100vw-1rem))] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto overscroll-contain p-3 lg:hidden"
              >
                <div className="space-y-3">
                  {canEditChapter && (
                    <>
                      <div className="flex flex-wrap gap-2">{publishAction}</div>
                      <div className="flex items-center gap-1 rounded-lg bg-slate-50 px-2 py-1" aria-label="文字格式" role="group">
                        {formatActions}
                      </div>
                    </>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    {!previewVersion && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsNotesOpen(!isNotesOpen);
                          setIsToolsOpen(false);
                        }}
                        aria-expanded={Boolean(isNotesOpen)}
                        className="flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 hover:bg-amber-50"
                      >
                        <Lightbulb size={16} aria-hidden="true" />
                        靈感記事板
                      </button>
                    )}
                    <SettingsPopover projectId={novelId} chapterId={chapterId} />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 border-t border-slate-100 pt-2">
                    <span className="text-xs font-medium text-slate-500">匯出作品</span>
                    {EXPORT_FORMATS.map(({ format, label }) => (
                      <a
                        key={format}
                        href={`/api/projects/${novelId}/export?format=${format}`}
                        download
                        onClick={() => setIsToolsOpen(false)}
                        className="flex min-h-10 items-center rounded-md px-2 text-sm font-medium text-blue-700 hover:bg-slate-50"
                      >
                        {label}
                      </a>
                    ))}
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          </div>

          <div className="hidden w-full flex-wrap items-center gap-1.5 sm:gap-3 lg:flex xl:w-auto xl:justify-end">

            <SettingsPopover projectId={novelId} chapterId={chapterId} />

            {saveActions}

            <div className="relative ml-auto xl:ml-2" ref={exportMenuRef}>
              <button
                onClick={() => setIsExportMenuOpen(!isExportMenuOpen)}
                className={`flex items-center justify-center size-10 rounded-lg transition-colors shadow-sm border cursor-pointer ${
                  isExportMenuOpen 
                    ? 'bg-slate-200 border-slate-300 text-slate-700' 
                    : 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-600'
                }`}
                aria-label="匯出整部作品"
                aria-expanded={isExportMenuOpen}
                title="匯出整部作品"
              >
                <Download size={18} />
              </button>

              {isExportMenuOpen && (
                <div className="absolute right-0 mt-2 w-44 bg-white border border-slate-200 rounded-xl shadow-lg z-50 overflow-hidden flex flex-col py-1 animate-in fade-in slide-in-from-top-2 duration-200">
                  <div className="px-3 py-2 text-xs font-bold text-slate-400 border-b border-slate-100 bg-slate-50/50">
                    匯出整部作品
                  </div>
                  {EXPORT_FORMATS.map(({ format, label }) => (
                    <a
                      key={format}
                      href={`/api/projects/${novelId}/export?format=${format}`}
                      download
                      onClick={() => setIsExportMenuOpen(false)}
                      className="flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
                    >
                      {label}
                    </a>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {canEditChapter && (
          <div className="hidden gap-1.5 px-3 py-1.5 bg-[#edf2fa] rounded-lg mx-6 mb-3 w-max border border-blue-100/50 shadow-sm lg:flex" aria-label="文字格式" role="group">
            {formatActions}
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-1 w-full overflow-hidden relative">
        {isNotesOpen !== null && (
          <div className={cn(
            'absolute inset-0 z-20 min-h-0 flex-col border-r border-gray-200 bg-white shadow-[4px_0_15px_rgba(0,0,0,0.03)] animate-in slide-in-from-left duration-300 lg:relative lg:w-80 lg:shrink-0',
            isNotesOpen && !previewVersion ? 'flex' : 'hidden'
          )}>
            <button type="button" onClick={() => setIsNotesOpen(false)} className="absolute right-2 top-2 z-10 grid size-10 place-items-center rounded-lg text-amber-800 hover:bg-amber-100 lg:hidden" aria-label="關閉記事板">
              <X size={18} />
            </button>
            <NotesPanel projectId={novelId} isWidget={true} isEditable={isEditable} />
            <div className="mt-auto p-4 border-t border-amber-100 bg-amber-50/50 shrink-0">
              <button
                onClick={() => window.open(`/novel_list/${novelId}/notes`, '_blank')}
                className="w-full flex items-center justify-center gap-2 py-2.5 bg-white border border-amber-200 rounded-xl text-amber-700 text-sm font-bold shadow-sm hover:bg-amber-100 hover:border-amber-300 transition-all group cursor-pointer"
              >
                <span>展開全域故事大綱</span> 
                <ExternalLink size={16} className="group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
              </button>
            </div>
          </div>
        )}

        {/* 編輯器容器與選取懸浮卡片 */}
        <div 
          ref={editorContainerRef} 
          className="flex-1 min-w-0 w-full overflow-y-auto bg-[#f8f9fa] flex flex-col items-center px-2 pb-16 sm:px-4 lg:pb-0 custom-scrollbar relative"
        >
          <div className="w-full max-w-[816px] h-auto shrink-0 bg-white border border-gray-200 shadow-[0_4px_25px_rgba(0,0,0,0.04)] p-4 sm:p-8 lg:p-[60px] md:min-h-[1100px] rounded-xl sm:rounded-2xl my-3 md:my-10 transition-all">
            <EditorContent editor={editor} />
          </div>

          <SelectionSettingsTooltip 
            allSettings={allSettings}
            containerRef={editorContainerRef}
            onOpenDetail={(item) => {
              openSettingDetail({ ...item });
            }}
          />
        </div>

        {/* 🌟 編輯器內部直連抽屜 */}
        {selectedSettingItem && (() => {
          const item = selectedSettingItem as any;
          const rawContent = item.content && typeof item.content === 'object' ? item.content : {};
          const category = (item.category || item.type || 'custom').toLowerCase();
          const allowedKeys = CATEGORY_ALLOWED_FIELDS[category];

          // 🌟 正確提取 titles
          const rawTitles = rawContent.titles || item.titles || (Array.isArray(item.title) ? item.title : undefined);
          const realTitles = Array.isArray(rawTitles)
            ? rawTitles.map((t: any) => String(t).trim()).filter((t: string) => t !== '' && t !== item.name)
            : (typeof rawTitles === 'string' && rawTitles.trim() !== '' && rawTitles.trim() !== item.name ? [rawTitles.trim()] : []);

          const mergedContent: Record<string, any> = {
            ...item,
            ...rawContent,
            titles: realTitles
          };

          const excludeKeys = [
            'id', 'projectId', 'category', 'formType', 'type', 'versions',
            'createdAt', 'updatedAt', 'name', 'title', 'deletedAt',
            'isChapterAssigned', 'isAssigned', 'chapters', 'content',
            'selectedEraName', 'sortWeight', 'matchScore', 'locationId'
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
            parentId: '隸屬大分區',
          };

          // 🎯 名稱反查函式：僅比對 ID 與 Name
          const resolveSettingName = (val: any): string => {
            if (!val) return '';
            const str = String(val).trim();
            if (!str) return '';

            const matched = allSettings.find(s => s.id === str || s.name?.trim().toLowerCase() === str.toLowerCase());
            return matched ? (matched.name || (matched as any).title || str) : str;
          };

          const validEntries = Object.entries(mergedContent).filter(([k, v]) => {
            if (excludeKeys.includes(k) || k === 'title') return false;
            if (allowedKeys && !allowedKeys.includes(k)) return false;
            if (v === undefined || v === null || v === '') return false;
            if (Array.isArray(v) && v.length === 0) return false;
            return true;
          });

          return (
            <aside className="absolute inset-y-0 right-0 w-full sm:max-w-96 bg-white border-l border-slate-200 z-50 flex flex-col shadow-2xl animate-in slide-in-from-right duration-200">
              <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs font-bold bg-blue-100 text-blue-700 px-2 py-0.5 rounded shrink-0">
                    {item.category?.toUpperCase() || 'SETTING'}
                  </span>
                  <h3 className="font-bold text-slate-800 truncate">
                    {item.name || item.title || "未命名設定"}
                  </h3>
                </div>
                <button
                  aria-label="關閉設定詳情"
                  onClick={() => setSelectedSettingItem(null)}
                  className="p-1 hover:bg-slate-200 rounded-lg text-slate-400 hover:text-slate-600 transition-colors cursor-pointer shrink-0"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {validEntries.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-slate-400 text-xs py-12">
                    尚無更詳細的屬性設定
                  </div>
                ) : (
                  validEntries.map(([key, value]) => {
                    const label = FIELD_LABEL_MAP[key] || key;
                    let displayVal = value;

                    // 🎯 1. 反查組織、陣營、地點
                    if (['faction', 'alliances', 'parentId', 'locationId'].includes(key)) {
                      displayVal = resolveSettingName(value);
                    }

                    // 🎯 2. 反查關聯人名
                    else if (key === 'relations' && Array.isArray(value)) {
                      displayVal = value.map((r: any) => {
                        if (typeof r === 'object' && r !== null) {
                          const relType = r.type || r.relation || '關聯';
                          const rawTarget = r.targetId || r.targetName || r.name || '';
                          const targetName = resolveSettingName(rawTarget) || '未知目標';
                          return `• [${relType}] ${targetName}`;
                        }
                        return `• ${resolveSettingName(r)}`;
                      }).join('\n');
                    } else if (Array.isArray(value)) {
                      // 🌟 修正：一般陣列直接轉純字串，絕不走 resolveSettingName
                      displayVal = value.map((v: any) => typeof v === 'object' ? JSON.stringify(v) : String(v)).join(', ');
                    } else if (typeof value === 'object' && value !== null) {
                      displayVal = JSON.stringify(value, null, 2);
                    }

                    return (
                      <div key={key} className="bg-slate-50 border border-slate-100 rounded-xl p-3 space-y-1">
                        <span className="text-[11px] font-bold text-slate-500">{label}</span>
                        <p className="text-xs text-slate-800 leading-relaxed whitespace-pre-line [overflow-wrap:anywhere] font-medium">
                          {String(displayVal)}
                        </p>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="p-3 border-t border-slate-100 bg-slate-50 shrink-0">
                <a
                  href={`/novel_list/${novelId}/settings`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-center gap-1.5 w-full py-2 bg-white border border-slate-200 rounded-lg text-xs font-bold text-blue-600 hover:bg-blue-50 transition-all shadow-sm"
                >
                  <span>在後台完整編輯</span>
                  <ExternalLink size={14} />
                </a>
              </div>
            </aside>
          );
        })()}
      </div>

      {isEditable && !previewVersion && (
        <div className={cn(selectedSettingItem && 'hidden', isNotesOpen && 'max-lg:hidden')}>
          <AssistantChat projectId={novelId} />
        </div>
      )}
      
    </div>
  )
}