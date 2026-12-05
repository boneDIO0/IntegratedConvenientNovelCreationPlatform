'use client'

import { useState, useEffect } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Image from 'next/image'
import { useSession } from 'next-auth/react'
import { DiscussionBoard } from '@/components/DiscussionBoard'
import { MessageCircle, ChevronDown, ChevronUp } from 'lucide-react'

// 定義回傳的資料型別
interface PublicChapter {
  id: string;
  title: string;
  publishedAt: string | null;
}

interface PublicProjectDetail {
  id: string;
  title: string;
  description: string | null;
  coverUrl: string | null;
  status: string;
  owner: {
    name: string | null;
    image: string | null;
  };
  chapters: PublicChapter[];
}

export default function PublicNovelDetailPage() {
  const params = useParams()
  const router = useRouter()
  const id = params.id as string
  const { data: session } = useSession()

  const [novel, setNovel] = useState<PublicProjectDetail | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')

  const [isDiscussionOpen, setIsDiscussionOpen] = useState(false)
  const [userRole, setUserRole] = useState<string>('VIEWER')

  useEffect(() => {
    const fetchNovelDetail = async () => {
      try {
        const res = await fetch(`/api/public/projects/${id}`)
        if (!res.ok) {
          if (res.status === 404) throw new Error('這本小說不存在或尚未公開。')
          throw new Error('讀取小說資料失敗。')
        }
        const data = await res.json()
        setNovel(data)
        setUserRole(data?.isOwner ? 'OWNER' : 'VIEWER')
      } catch (err: any) {
        setError(err.message)
      } finally {
        setIsLoading(false)
      }
    }

    if (id) fetchNovelDetail()
  }, [id])

  if (isLoading) return <div className="min-h-screen flex items-center justify-center bg-[#f8f9fa]">載入中...</div>
  if (error) return <div className="min-h-screen flex items-center justify-center bg-[#f8f9fa] text-red-500 font-bold">{error}</div>
  if (!novel) return null

  return (
    <div className="min-h-screen bg-[#f8f9fa] text-gray-800 font-sans pb-10 pt-4 sm:pb-20 sm:pt-12">
      
      {/* 🌟 修改 1：移除了原本這裡的 sticky 返回大廳 Navbar */}

      <div className="max-w-5xl mx-auto px-3 sm:px-6">
        
        {/* 區塊 1：小說基本資訊 (Hero Section) */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-4 sm:p-8 flex flex-col md:flex-row gap-4 sm:gap-8 mb-6 sm:mb-10">
          {/* 封面圖 */}
          <div className="w-full max-w-56 self-center md:max-w-none md:self-start md:w-64 aspect-[3/4] md:aspect-auto md:h-80 bg-gray-100 rounded-xl overflow-hidden shrink-0 relative border border-gray-200 shadow-inner">
            {novel.coverUrl ? (
              <Image 
                src={novel.coverUrl} 
                alt={novel.title} 
                fill 
                className="object-cover"
                unoptimized
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center text-gray-400">
                <span className="text-4xl mb-2">📖</span>
                <span className="text-sm font-medium">暫無封面</span>
              </div>
            )}
          </div>

          {/* 文字資訊區 */}
          <div className="flex-1 min-w-0 flex flex-col">
            <div className="flex items-center gap-3 mb-2">
              <span className={`px-3 py-1 text-xs font-bold rounded-full ${novel.status === 'COMPLETED' ? 'bg-amber-100 text-amber-700' : 'bg-blue-100 text-blue-700'}`}>
                {novel.status === 'COMPLETED' ? '已完結' : '連載中'}
              </span>
            </div>
            
            <h1 className="text-2xl sm:text-4xl font-extrabold text-gray-900 mb-4 tracking-tight [overflow-wrap:anywhere]">{novel.title}</h1>
            
            <div className="flex items-center gap-3 mb-6">
              <div className="w-8 h-8 shrink-0 rounded-full bg-purple-100 overflow-hidden flex items-center justify-center text-purple-700 font-bold border border-purple-200">
                {novel.owner.image ? (
                  <Image src={novel.owner.image} alt="author" width={32} height={32} />
                ) : (
                  novel.owner.name?.charAt(0) || '作'
                )}
              </div>
              <span className="text-gray-600 font-medium">{novel.owner.name || '匿名作者'}</span>
            </div>

            <div className="bg-gray-50 rounded-xl p-5 flex-1 border border-gray-100">
              <h3 className="text-sm font-bold text-gray-400 mb-2 uppercase tracking-wider">作品簡介</h3>
              <p className="text-gray-700 leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
                {novel.description || '作者很神秘，什麼都沒有寫...'}
              </p>
            </div>
          </div>
        </div>

        {/* 區塊 2：章節目錄 */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden">
          <div className="px-4 py-4 sm:px-8 sm:py-5 border-b border-gray-100 bg-gray-50 flex items-center justify-between">
            <h2 className="text-xl font-bold text-gray-800">章節目錄</h2>
            <span className="text-sm text-gray-500 font-medium">共 {novel.chapters.length} 章</span>
          </div>
          
          {novel.chapters.length === 0 ? (
            <div className="p-16 text-center text-gray-400 font-medium">
              作者尚未發布任何章節，請耐心等候更新！
            </div>
          ) : (
            // 🌟 修改 2：移除 grid-cols-2 的雙欄設計，改為單欄 (flex-col)，並讓按鈕邊界貼齊 (無左右 padding)
            <div className="flex flex-col">
              {novel.chapters.map((chapter, index) => (
                <div 
                  key={chapter.id}
                  onClick={() => router.push(`/explore/${id}/${chapter.id}`)}
                  // 修改樣式：將原本的 rounded-xl 拿掉，改用 border-b，並讓左右 padding (px) 填滿空間
                  className="flex items-center justify-between gap-2 px-4 py-4 sm:px-8 sm:py-5 hover:bg-blue-50 cursor-pointer group transition-colors border-b border-gray-50 last:border-0"
                >
                  <div className="flex min-w-0 items-center gap-2 sm:gap-4">
                    <span className="text-gray-400 font-mono text-sm w-6 text-right shrink-0">
                      {index + 1}.
                    </span>
                    <span className="text-gray-700 font-medium group-hover:text-blue-700 [overflow-wrap:anywhere] transition-colors text-base sm:text-lg">
                      {chapter.title || '未命名章節'}
                    </span>
                  </div>
                  <span className="text-sm text-gray-400 shrink-0">
                    {chapter.publishedAt ? new Date(chapter.publishedAt).toLocaleDateString() : ''}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 區塊 3：留言板 */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden transition-all duration-300">
          {/* 摺疊按鈕標題列 */}
          <button 
            onClick={() => setIsDiscussionOpen(!isDiscussionOpen)}
            className="w-full px-4 py-4 sm:px-8 sm:py-5 bg-gray-50 hover:bg-blue-50/50 flex items-center justify-between transition-colors focus:outline-none"
          >
            <div className="flex items-center gap-3">
              <div className={`p-2 rounded-lg transition-colors ${isDiscussionOpen ? 'bg-blue-100 text-blue-600' : 'bg-gray-200 text-gray-500'}`}>
                <MessageCircle size={20} />
              </div>
              <h2 className="text-xl font-bold text-gray-800">讀者討論區</h2>
            </div>
            <div className="text-gray-400">
              {isDiscussionOpen ? <ChevronUp size={24} /> : <ChevronDown size={24} />}
            </div>
          </button>
          
          {/* 展開後的內容區 */}
          {isDiscussionOpen && (
            <div className="p-2 border-t border-gray-100 bg-gray-50/30 animate-in fade-in slide-in-from-top-2 duration-300">
              <DiscussionBoard 
                projectId={id} 
                channelId="explore"
                mode="public"
                currentUserRole={userRole} 
              />
            </div>
          )}
        </div>

      </div>
    </div>
  )
}