'use client'

import { useParams } from 'next/navigation'
import { NotesPanel } from '@/components/NotesPanel'
import { useEditorUI } from '@/contexts/EditorUIContext'

export default function NotesPage() {
  const params = useParams()
  const novelId = params.novelId as string
  const { isEditable } = useEditorUI()

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-hidden">
      <div className="flex-1 min-h-0 w-full">
        <NotesPanel
          projectId={novelId}
          isWidget={false}
          isEditable={isEditable}
        />
      </div>
    </div>
  )
}
