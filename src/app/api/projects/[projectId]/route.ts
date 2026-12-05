import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth/next'
import { put } from '@vercel/blob'
import prisma from '@/lib/prisma'
import { authOptions } from '@/lib/auth/config'
import { NOVEL_TAGS, MAX_NOVEL_TAGS } from '@/lib/novelTags'

const MAX_COVER_BYTES = 5 * 1024 * 1024

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session || !session.user?.email) {
      return NextResponse.json({ error: '請先登入' }, { status: 401 })
    }

    const { projectId } = await context.params

    const user = await prisma.user.findUnique({ where: { email: session.user.email } })
    if (!user) return NextResponse.json({ error: '找不到使用者' }, { status: 404 })

    const existingProject = await prisma.project.findFirst({
      where: { id: projectId, ownerId: user.id, deletedAt: null },
      select: { id: true },
    })
    if (!existingProject) {
      return NextResponse.json({ error: '沒有權限修改或專案不存在' }, { status: 403 })
    }

    // 1. 解析 FormData，支援封面圖片上傳
    const formData = await request.formData()
    const title = formData.get('title') as string
    const descriptionValue = formData.get('description')
    const coverFile = formData.get('cover') as File | null
    const status = formData.get('status')
    const tagsValue = formData.get('tags')

    if (!title) {
      return NextResponse.json({ error: '標題不能為空' }, { status: 400 })
    }

    // 小說狀態只接受 Prisma ProjectStatus 中定義的值，避免任意字串寫入資料庫。
    const validStatuses = ['DRAFT', 'SERIALIZING', 'COMPLETED'] as const
    type ProjectStatusValue = (typeof validStatuses)[number]

    if (status !== null && (typeof status !== 'string' || !validStatuses.includes(status as ProjectStatusValue))) {
      return NextResponse.json({ error: '無效的小說狀態' }, { status: 400 })
    }

    // 準備要更新的資料物件。前端送來 status 時一併寫入，讓「標記為已完結」真正生效。
    const updateData: {
      title: string
      description?: string | null
      coverUrl?: string
      status?: ProjectStatusValue
      tags?: string[]
    } = { title }

    // 只有前端真的送出 description 時才更新，避免其他 PATCH 呼叫意外把既有簡介清空。
    if (typeof descriptionValue === 'string') {
      updateData.description = descriptionValue.trim() || null
    }

    if (typeof status === 'string') {
      updateData.status = status as ProjectStatusValue
    }

    if (typeof tagsValue === 'string') {
      try {
        const parsed = JSON.parse(tagsValue)
        const allowedTags = new Set<string>(NOVEL_TAGS)
        const validTags = Array.isArray(parsed) && parsed.every((tag) =>
          typeof tag === 'string' && allowedTags.has(tag)
        )

        if (!validTags || parsed.length > MAX_NOVEL_TAGS) {
          return NextResponse.json({ error: `小說標籤最多選擇 ${MAX_NOVEL_TAGS} 個，且只能使用系統提供的標籤` }, { status: 400 })
        }

        updateData.tags = [...new Set(parsed)]
      } catch {
        return NextResponse.json({ error: '無效的小說標籤格式' }, { status: 400 })
      }
    }

    // 2. 驗證權限通過後，再驗證圖片格式與大小並上傳至 Vercel Blob
    if (coverFile && coverFile.size > 0) {
      if (!coverFile.type.startsWith('image/')) {
        return NextResponse.json({ error: '封面僅支援圖片格式' }, { status: 400 })
      }
      if (coverFile.size > MAX_COVER_BYTES) {
        return NextResponse.json({ error: '封面圖片大小不可超過 5MB' }, { status: 400 })
      }
      const blob = await put(coverFile.name, coverFile, {
        access: 'public',
        addRandomSuffix: true,
      })
      updateData.coverUrl = blob.url
    }

    // 3. 寫入資料庫
    const updatedProject = await prisma.project.update({
      where: {
        id: projectId,
        ownerId: user.id,
      },
      data: updateData
    })

    return NextResponse.json(updatedProject)
  } catch (error) {
    console.error('修改專案失敗:', error)
    return NextResponse.json({ error: '伺服器發生錯誤' }, { status: 500 })
  }
}

// 🗑️ 刪除：把小說丟進垃圾桶 (軟刪除)
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session || !session.user?.email) {
      return NextResponse.json({ error: '請先登入' }, { status: 401 })
    }

    const { projectId } = await context.params
    const user = await prisma.user.findUnique({ where: { email: session.user.email } })
    if (!user) return new NextResponse("找不到使用者", { status: 404 })

    const result = await prisma.project.updateMany({
      where: { id: projectId, ownerId: user.id, deletedAt: null },
      data: { deletedAt: new Date() }
    })

    if (result.count === 0) {
      return new NextResponse("沒有權限刪除或專案不存在", { status: 403 })
    }

    return new NextResponse("刪除成功", { status: 200 })
  } catch (error) {
    console.error("DELETE Project Error:", error)
    return new NextResponse("Internal Server Error", { status: 500 })
  }
}
