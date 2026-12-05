'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { Ellipsis } from 'lucide-react'
import NovelSetting from '@/components/NovelSetting'
import NovelCard from '@/components/NovelCard'
import NovelPagination from '@/components/NovelPagination'
import { ProjectRole, PROJECT_ROLES } from '@/lib/roles'

const NOVELS_PER_PAGE = 20

export interface ProjectIndexItem {
  id: string;
  title: string;
  createdAt: string; 
  coverUrl?: string; 
  description?: string | null;
  status?: string; // 👈 修正 1：加上 status 屬性，讓 TypeScript 認得它
  tags?: string[];
  role?: ProjectRole;
}

interface PaginatedProjectsResponse {
  items: ProjectIndexItem[];
  pagination: {
    page: number;
    totalPages: number;
  };
}

export default function NovelListPage() {
  const router = useRouter()
  const [projects, setProjects] = useState<ProjectIndexItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [currentPage, setCurrentPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)

  const [contextMenu, setContextMenu] = useState(null as { x: number; y: number; projectId: string } | null)
  const [deleteModal, setDeleteModal] = useState({ visible: false, projectId: null as string | null })
  
  const [formModal, setFormModal] = useState({
    isOpen: false,
    mode: 'create' as 'create' | 'edit',
    projectId: null as string | null,
    initialTitle: '',
    initialCoverUrl: '',
    initialDescription: '',
    initialStatus: 'DRAFT',
    initialTags: [] as string[]
  })

  const fetchProjects = useCallback(async (page: number) => {
    setIsLoading(true)
    try {
      const res = await fetch(`/api/projects?page=${page}&limit=${NOVELS_PER_PAGE}`)
      if (res.status === 401) {
        alert("請先登入！")
        return
      }

      if (!res.ok) {
        const errorText = await res.text() // 讀取純文字錯誤
        throw new Error(errorText || '伺服器發生錯誤')
      }

      const data: PaginatedProjectsResponse = await res.json()
      setProjects(data.items)
      setTotalPages(data.pagination.totalPages)

      if (data.pagination.page !== page) {
        setCurrentPage(data.pagination.page)
      }
    } catch (error) {
      console.error("載入失敗", error)
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void fetchProjects(currentPage)
  }, [currentPage, fetchProjects])

  useEffect(() => {
    const handleClickOutside = () => setContextMenu(null)
    window.addEventListener('click', handleClickOutside)
    return () => window.removeEventListener('click', handleClickOutside)
  }, [])

  const handleModalSubmit = async (title: string, file: File | null, description: string, status?: string, tags?: string[]) => {
    const formData = new FormData()
    formData.append('title', title)
    formData.append('description', description)
    if (file) formData.append('cover', file)
    if (status) formData.append('status', status)
    if (tags) formData.append('tags', JSON.stringify(tags))

    if (formModal.mode === 'create') {
      const res = await fetch('/api/projects', { method: 'POST', body: formData })
      if (!res.ok) throw new Error('新增失敗')
      
      const newProject = await res.json()
      router.push(`/novel_list/${newProject.id}`)
    } else if (formModal.mode === 'edit' && formModal.projectId) {
      const res = await fetch(`/api/projects/${formModal.projectId}`, {
        method: 'PATCH',
        body: formData 
      })
      if (!res.ok) throw new Error('修改失敗')
      
      void fetchProjects(currentPage)
    }
  }

  const openProjectMenu = (projectId: string, x: number, y: number) => {
    setContextMenu({
      projectId,
      x: Math.min(Math.max(x, 8), window.innerWidth - 144),
      y: Math.min(Math.max(y, 8), window.innerHeight - 104),
    })
  }

  const handleContextMenu = (e: React.MouseEvent, projectId: string) => {
    e.preventDefault()
     
    const targetProject = projects.find(p => p.id === projectId)

    if (targetProject?.role !== PROJECT_ROLES.OWNER) {
      console.log("權限不足：僅有擁有者可進行專案設定與刪除")
      return 
    }
    
    openProjectMenu(projectId, e.clientX, e.clientY)
  }

  const handleDeleteConfirm = async () => {
    if (!deleteModal.projectId) return
    try {
      const res = await fetch(`/api/projects/${deleteModal.projectId}`, { method: 'DELETE' })
      if (!res.ok) {
        const errText = await res.text().catch(() => '')
        alert(errText || "刪除失敗，請確認權限或稍後再試")
        return
      }
      setDeleteModal({ visible: false, projectId: null })
      void fetchProjects(currentPage)
    } catch {
      alert("刪除失敗")
    }
  }

  if (isLoading) {
    return <div className="min-h-screen flex items-center justify-center bg-[#f8f9fa]">載入中...</div>
  }

  return (
    <div className="min-h-screen bg-[#f8f9fa] text-gray-800 font-sans px-3 py-5 sm:p-10 relative">
      <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3 mb-5 sm:mb-10">
        <div>
          <h1 className="text-3xl font-bold text-gray-900">我的作品庫</h1>
          <p className="text-gray-500 mt-2">選擇一本小說開始撰寫，或開啟作品選單進行管理。</p>
        </div>
        <button 
          // 👈 修正 2：補上 initialStatus，確保符合 state 定義
          onClick={() => setFormModal({ isOpen: true, mode: 'create', projectId: null, initialTitle: '', initialCoverUrl: '', initialDescription: '', initialStatus: 'DRAFT', initialTags: [] })}
          className="bg-blue-600 text-white px-6 py-2.5 rounded-full font-bold hover:bg-blue-700 transition-all shadow-md active:scale-95 flex items-center gap-2"
        >
          <span className="text-xl leading-none">+</span> 新增小說
        </button>
      </div>

      <div className="max-w-6xl mx-auto grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-6 lg:gap-[18px]">
        {projects.length === 0 ? (
          <div className="col-span-full py-20 text-center text-gray-400 border-2 border-dashed border-gray-300 rounded-xl">
            目前還沒有作品，點擊右上角開始你的第一本小說吧！
          </div>
        ) : (
          projects.map((project) => (
            <div key={project.id} className="relative flex min-w-0">
              <NovelCard
                project={project}
                onClick={() => router.push('/novel_list/' + project.id)}
                onContextMenu={(e) => handleContextMenu(e, project.id)}
              />
              {project.role === PROJECT_ROLES.OWNER && (
                <button
                  type="button"
                  aria-label={project.title + ' 的作品選單'}
                  aria-expanded={contextMenu?.projectId === project.id}
                  className="absolute right-2 top-2 grid size-11 place-items-center rounded-full border border-slate-200 bg-white text-slate-700 shadow-sm hover:bg-slate-50"
                  onClick={(event) => {
                    event.stopPropagation()
                    if (contextMenu?.projectId === project.id) {
                      setContextMenu(null)
                      return
                    }
                    const anchor = event.currentTarget.getBoundingClientRect()
                    openProjectMenu(project.id, anchor.right - 136, anchor.bottom + 4)
                  }}
                >
                  <Ellipsis size={20} aria-hidden="true" />
                </button>
              )}
            </div>
          ))
        )}
      </div>

      <NovelPagination
        currentPage={currentPage}
        totalPages={totalPages}
        onPageChange={setCurrentPage}
      />

      <NovelSetting 
        isOpen={formModal.isOpen}
        mode={formModal.mode}
        initialTitle={formModal.initialTitle}
        initialCoverUrl={formModal.initialCoverUrl}
        initialDescription={formModal.initialDescription}
        initialStatus={formModal.initialStatus}
        initialTags={formModal.initialTags}
        onClose={() => setFormModal({ ...formModal, isOpen: false })}
        onSubmit={handleModalSubmit}
      />

      {contextMenu && (
        <div 
          className="fixed z-70 w-[136px] overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg"
          style={{ top: contextMenu.y, left: contextMenu.x }}
        >
          <button 
            className="w-full min-h-11 text-left px-4 py-2 text-sm text-gray-700 hover:bg-blue-50 hover:text-blue-600"
            onClick={(e) => {
              e.stopPropagation()
              const targetNovel = projects.find(n => n.id === contextMenu.projectId)
              setFormModal({ 
                isOpen: true, 
                mode: 'edit', 
                projectId: contextMenu.projectId, 
                initialTitle: targetNovel?.title || '',
                initialCoverUrl: targetNovel?.coverUrl || '',
                initialDescription: targetNovel?.description || '',
                initialStatus: targetNovel?.status || 'DRAFT',
                initialTags: targetNovel?.tags || []
              })
              setContextMenu(null)
            }}
          >
            小說設定
          </button>
          <button 
            className="w-full min-h-11 text-left px-4 py-2 text-sm text-red-600 hover:bg-red-50"
            onClick={(e) => {
              e.stopPropagation()
              setDeleteModal({ visible: true, projectId: contextMenu.projectId })
              setContextMenu(null)
            }}
          >
            刪除作品
          </button>
        </div>
      )}

      {deleteModal.visible && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-70 p-3" onClick={() => setDeleteModal({...deleteModal, visible: false})}>
          <div className="bg-white p-5 sm:p-6 rounded-xl w-full max-w-96 max-h-[calc(100dvh-1.5rem)] overflow-y-auto shadow-xl" onClick={e => e.stopPropagation()}>
            <h2 className="text-xl font-bold mb-2 text-red-600">確定要刪除嗎？</h2>
            <p className="text-gray-600 mb-6">此動作將把作品移至垃圾桶，確定要繼續嗎？</p>
            <div className="flex justify-end gap-3">
              <button onClick={() => setDeleteModal({...deleteModal, visible: false})} className="px-4 py-2 text-gray-500 hover:bg-gray-100 rounded">取消</button>
              <button onClick={handleDeleteConfirm} className="px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700 font-medium">確認刪除</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
