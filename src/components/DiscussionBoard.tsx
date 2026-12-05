// 留言板元件
'use client'
/* declare to be a client component
useState and onClick are available */

import { useState, useEffect, useRef } from 'react';
import { useSession } from 'next-auth/react';
import { Button } from '@/components/ui/button';
import { Message } from '@/types/message';
import { Reply, X } from 'lucide-react';
import CommentEditor from '@/components/CommentEditor';
import { cn } from '@/lib/utils'

interface DiscussionBoardProps {
  projectId: string;
  channelId?: string;
  mode?: 'private' | 'public';
  currentUserRole?: string; 
  isWidget?: boolean; 
}

interface MemberItem {
  id: string;
  display: string;
}

function stripHtmlToPlainText(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

export function DiscussionBoard({ 
  projectId, 
  channelId = 'general', 
  mode = 'private', 
  currentUserRole,
  isWidget = false
}: DiscussionBoardProps) {
  const { data: session } = useSession();
  const [serverRole, setServerRole] = useState<string | null>(null);
  const normalizedUserRole = (currentUserRole || serverRole || 'VIEWER').toUpperCase();
  const apiBaseUrl = mode === 'public' ? '/api/public/discussions' : '/api/discussions';

  /* 建立狀態儲存使用者的輸入和 API 的回應
     記住現在正在編輯哪一則留言的 ID (null 代表沒在編輯) */
  const [editingId, setEditingId] = useState<string | null>(null);
  // 記住編輯框裡面的文字
  const [editContent, setEditContent] = useState('');
  const [content, setContent] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [titles, setTitles] = useState({ projectTitle: '', chapterTitle: '' });
  const [messages, setMessages] = useState<Message[]>([]);
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const [projectMembers, setProjectMembers] = useState<MemberItem[]>([]);
  // 用來在點擊回覆時，讓畫面自動捲動到輸入框
  const inputRef = useRef<HTMLDivElement>(null);

  const fetchMessages = async () => {
    if (!projectId || projectId === 'undefined') return;
    try {
      const res = await fetch(`${apiBaseUrl}?projectId=${projectId}&channelId=${channelId}`);      const json = await res.json();
      setMessages(json.data || []);
      if (json.meta) {
        setTitles({
          projectTitle: json.meta.projectTitle,
          chapterTitle: json.meta.chapterTitle
        });
        if (json.meta.currentUserRole) {
          setServerRole(String(json.meta.currentUserRole));
        }
      }
    } catch (error) {
      console.error('抓取留言失敗', error);
    }
  };

  const fetchMembers = async () => {
    if (!projectId || projectId === 'undefined' || mode === 'public') return; // 公開大廳可能不需要 @ 人功能，視你的需求而定
    try {
      const res = await fetch(`/api/projects/${projectId}/members`);
      const json = await res.json();
      if (res.ok && json.members) {
        const membersList = json.members.map((m: any) => ({
          id: m.id,
          display: m.name || '未知使用者'
        }));
        setProjectMembers([
          { id: 'ALL', display: '所有人' },
          ...membersList
        ]);
      }
    } catch (error) {
      console.error('抓取成員失敗', error);
    }
  };

  // 網頁一載入時自動執行一次抓取
  useEffect(() => {
    fetchMessages();
    fetchMembers();
    // 每 15 秒執行一次
    const pollingInterval = setInterval(() => {
      fetchMessages();
    }, 15 * 1000); 
    
    return () => clearInterval(pollingInterval);
  }, [projectId, channelId, apiBaseUrl]);

  const hasContent = stripHtmlToPlainText(content).length > 0;
  const hasEditContent = stripHtmlToPlainText(editContent).length > 0;

  // 將資料給後端 API
  const handleSubmit = async () => {
    if (!hasContent) return;

    if (!session?.user?.id) {
      alert("請先登入才能留言！");
      return;
    }

    setIsLoading(true);

    const mentionRegex = /data-id="([^"]+)"/g;
    const extractedMentions = [];
    let match;
    // 從 HTML 中萃取所有 data-id
    while ((match = mentionRegex.exec(content)) !== null) { 
      extractedMentions.push(match[1]);
    }
    // 過濾重複的 ID
    const uniqueMentions = Array.from(new Set(extractedMentions));

    try {
      const res = await fetch(`${apiBaseUrl}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: projectId,
          content: content,
          mentions: uniqueMentions,
          channelId: channelId,
          referencedMessageId: replyingTo ? replyingTo.id : null
        }),
      });

      // API 回傳成功
      if (res.ok) {
        setContent(''); // 清空輸入框
        setReplyingTo(null); // 清空回覆狀態
        fetchMessages(); // 重新抓取一次最新留言，畫面就會自動更新
      } else {
        const errorText = await res.text();
        try {
          const err = JSON.parse(errorText);
          alert(`留言發布失敗: ${err.message}`);
        } catch (e) {
          console.error("API 回傳了非 JSON 格式:", errorText);
          alert(`留言發布失敗: 伺服器錯誤 (${res.status})`);
        }
      }
    } catch (error: any) {
      // 捕捉錯誤並顯示給使用者看
      alert('留言發布失敗' + error.message);
    } finally {
      setIsLoading(false); // 解除按鈕鎖定
    }
  };

  // 發送更新指令給後端
  const handleUpdate = async (id: string) => {
    if (!hasEditContent) return;
    
    const mentionRegex = /data-id="([^"]+)"/g;
    const extractedMentions = [];
    let match;
    while ((match = mentionRegex.exec(editContent)) !== null) { 
      extractedMentions.push(match[1]);
    }
    const uniqueMentions = Array.from(new Set(extractedMentions));
    
    try{
      const res = await fetch(`${apiBaseUrl}/${id}`, {
        method: 'PUT', 
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: editContent, mentions: uniqueMentions }), 
      });
      if (res.ok) {
        setEditingId(null);
        fetchMessages();
      } else {
        const errData = await res.json().catch(() => ({}));
        alert(`編輯失敗: ${errData.message || errData.error || '請稍後再試'}`);
      }
    } catch {
      alert('編輯過程發生錯誤');
    }
  }

  // 發送刪除指令給後端
  const handleDelete = async (id: string) => {
    if (!window.confirm('確認要刪除這則留言嗎？這項操作將無法復原！')) return;

    try{
      const res = await fetch(`${apiBaseUrl}/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setMessages((prevMessages) => prevMessages.filter((msg) => msg.id !== id));
      } else {
        const errData = await res.json().catch(() => ({}));
        alert(`刪除失敗: ${errData.message || errData.error || '權限不足或伺服器錯誤'}`);
      }
    } catch {
      alert('刪除過程發生錯誤');
    }
  }

  const handleReplyClick = (msg: Message) => {
    setReplyingTo(msg);
    inputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  return (
    <div className={cn(
      "w-full mx-auto",
      isWidget ? "h-full flex flex-col space-y-3" : "max-w-3xl mt-4 sm:mt-10 space-y-4 sm:space-y-6"
    )}>
      {/* --- 標題區塊 --- */}
      <div>
        {!isWidget && mode === 'private' && (
          <h1 className="text-3xl font-extrabold text-slate-800 flex items-center gap-3">
          <span>《{titles.projectTitle}》</span> 
          <span className="text-blue-600">
            {titles.chapterTitle ? `${titles.chapterTitle} 的討論區` : '協作討論區'}
          </span>
        </h1>
        )}
      </div>
      {/* --- 輸入區塊 --- */}
      <div
        ref={inputRef}
        className={cn("border rounded-lg shadow-sm bg-white shrink-0", isWidget ? "p-2 sm:p-3" : "p-3 sm:p-6")}
      >
        {!isWidget && (
          <h2 className="text-xl font-bold mb-4">{mode === 'public' ? '發表評論' : '新增留言'}</h2>
        )}
        
        {replyingTo && (
          <div className="mb-3 flex items-start justify-between bg-indigo-50 border border-indigo-100 rounded-lg p-3 text-sm text-indigo-800 animate-in fade-in slide-in-from-top-2">
            <div>
              <span className="font-bold mr-2">正在回覆 {replyingTo.users?.name || '未知使用者'}：</span>
              <span className="text-indigo-600 line-clamp-1">{stripHtmlToPlainText(replyingTo.content)}</span>
            </div>
            <button 
              onClick={() => setReplyingTo(null)}
              className="text-indigo-400 hover:text-indigo-700 p-1 rounded-md transition-colors"
              title="取消回覆"
            >
              <X size={16} />
            </button>
          </div>
        )}

        <div className="mb-4 relative z-10">
          <CommentEditor
            value={content}
            onChange={(html: string) => setContent(html)}
            members={mode === 'public' ? [] : projectMembers}
            placeholder={
              mode === 'public'
                ? (replyingTo ? "寫下你的回覆..." : "分享你的閱讀心得...")
                : (replyingTo ? "寫下你的回覆... (輸入 @ 可標記成員)" : "在這裡暢所欲言... (輸入 @ 可標記成員)")
            }
            disabled={isLoading}
            minHeight={isWidget ? "60px" : "96px"}
          />
        </div>

        <div className="flex justify-end">
          <Button size={isWidget ? "sm" : "default"} onClick={handleSubmit} disabled={isLoading || !hasContent}>
            {isLoading ? '傳送中...' : '發布留言'}
          </Button>
        </div>
      </div>

      {/* --- 留言列表區塊 --- */}
      <div className={cn("space-y-4", isWidget ? "flex-1 overflow-y-auto pr-1 custom-scrollbar pb-4" : "")}>
        {!isWidget && (
          <h2 className="text-lg font-bold text-gray-700">
            {mode === 'public' ? '讀者評論' : '內部討論'} ({messages?.length || 0})
          </h2>
        )}
        
        {messages?.length === 0 ? (
          <p className="text-gray-500 text-center py-4">目前還沒有討論，來搶頭香吧！</p>
        ) : (
          // 以 map 迴圈將陣列裡的每一筆資料變成一個 UI 卡片
          messages.map((msg) => {
            const currentUserId = session?.user?.id;
            const isAuthor = currentUserId === msg.authorId;
            // 判斷按鈕顯示邏輯
            const canEdit = isAuthor; // 只有本人能改
            const canDelete = isAuthor || normalizedUserRole === 'OWNER'; // 本人或管理員能刪

            // 判斷這則留言是否有回覆其他人
            const parentMsg = msg.projectMessages;

            const authorRoleBadge = msg.users?.role?.toUpperCase();

            return (
              <div key={msg.id} className={cn("border rounded-lg bg-gray-50", isWidget ? "p-3" : "p-4")}>
                
                {parentMsg && (
                  <div className="mb-3 sm:ml-11 flex flex-wrap items-center gap-2 text-xs text-slate-500 bg-slate-50 p-2 rounded-md border border-slate-100">
                    <Reply size={14} className="text-slate-400 shrink-0 transform scale-x-[-1]" />
                    <span className="font-semibold shrink-0">回覆 {parentMsg.users?.name || '某人'}:</span>
                    <span className="truncate opacity-80">{stripHtmlToPlainText(parentMsg.content)}</span>
                  </div>
                )}

                <div className="flex justify-between items-start mb-2">
                  <div className="flex items-center gap-3">
                    {msg.users?.image ? (
                      <img 
                        src={msg.users.image} 
                        alt={msg.users.name || 'User'} 
                        className={cn("rounded-full border border-gray-200 object-cover shrink-0 shadow-sm", isWidget ? "w-6 h-6" : "w-8 h-8")}
                      />
                    ) : (
                      <div className={cn("rounded-full bg-indigo-100 text-indigo-600 flex items-center justify-center font-bold shrink-0 border border-indigo-200", isWidget ? "w-6 h-6 text-xs" : "w-8 h-8 text-sm")}>
                        {msg.users?.name?.charAt(0) || '?'}
                      </div>
                    )}
                    
                    <div className="flex flex-col">
                      <span className="font-bold text-sm text-slate-800 flex items-center gap-2">
                        {msg.users?.name || '未知使用者'}

                        {authorRoleBadge === 'OWNER' && (
                          <span className="text-[10px] bg-amber-100 text-amber-700 border border-amber-200 px-1.5 py-0.5 rounded font-bold">主作者</span>
                        )}
                        {authorRoleBadge === 'EDITOR' && (
                          <span className="text-[10px] bg-indigo-100 text-indigo-700 border border-indigo-200 px-1.5 py-0.5 rounded font-bold">共同作者</span>
                        )}

                        {/* 本人徽章 */}
                        {isAuthor && !authorRoleBadge && (
                          <span className="text-[10px] bg-slate-200 text-slate-600 px-1.5 py-0.5 rounded-sm font-semibold">你</span>
                        )}
                      </span>

                      <span className="text-[11px] text-slate-400 mt-0.5">
                        {new Date(msg.createdAt).toLocaleString(undefined, {
                          month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
                        })}
                      </span>
                    </div>
                  </div>
                  
                  <div className="flex items-center gap-1">
                    {canEdit && (
                      <Button 
                        variant="ghost" 
                        size="xs" 
                        onClick={() => { setEditingId(msg.id); setEditContent(msg.content); }}
                        title="編輯留言"
                      >
                        🖋️
                      </Button>
                    )}

                    {canDelete && (
                      <Button 
                        variant="destructive" 
                        size="xs" 
                        onClick={() => handleDelete(msg.id)}
                        title="刪除留言"
                      >
                        🗑️
                      </Button>
                    )}

                    <Button 
                      variant="ghost" 
                      size="sm"
                      className="h-8 px-2 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50"
                      onClick={() => handleReplyClick(msg)}
                      title="回覆此留言"
                    >
                      <Reply size={16} className="mr-1" />
                      <span className="text-xs font-semibold">回覆</span>
                    </Button>

                  </div>
                </div>

                {editingId === msg.id ? (
                  <div className="mt-2 ml-11">
                    <div className="mb-2 relative z-10">
                      <CommentEditor
                        value={editContent}
                        onChange={(html: string) => setEditContent(html)}
                        members={mode === 'public' ? [] : projectMembers}
                        placeholder={
                          mode === 'public'
                            ? "編輯你的評論..."
                            : "編輯留言... (輸入 @ 可標記成員)"
                        }
                        disabled={isLoading}
                        minHeight={isWidget ? "60px" : "96px"}
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button size="xs" variant="ghost" onClick={() => setEditingId(null)}>取消</Button>
                      <Button size="xs" onClick={() => handleUpdate(msg.id)} disabled={!hasEditContent}>儲存</Button>
                    </div>
                  </div>
                ) : (
                  <div 
                    className="text-gray-800 ml-11 prose prose-sm max-w-none" 
                    dangerouslySetInnerHTML={{ __html: msg.content }} 
                  />
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}