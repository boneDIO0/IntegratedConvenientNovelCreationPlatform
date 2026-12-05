import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { verifyProjectAccess } from '@/lib/auth-utils'
import { PROJECT_ROLES } from '@/lib/roles'
import {
  buildRevisionMatch,
  nextMonotonicUpdatedAt,
  parseRevisionDate,
} from '@/lib/optimistic-lock'

async function getLatestChapterAuthor(chapterId: string) {
  const latestCheckpoint = await prisma.checkpoint.findFirst({
    where: {
      targetId: chapterId,
      targetType: {
        equals: 'CHAPTER',
        mode: 'insensitive',
      },
    },
    orderBy: { createdAt: 'desc' },
    select: {
      authorId: true,
      author: {
        select: { name: true },
      },
    },
  })

  return {
    lastAuthorId: latestCheckpoint?.authorId ?? null,
    lastAuthorName: latestCheckpoint?.author?.name ?? null,
  }
}

// 📥 讀取：撈出這個章節的標題、內容與最新修訂資訊（支援 ?metaOnly=1 輕量輪詢）
export async function GET(
  request: Request,
  context: { params: Promise<{ projectId: string; chapterId: string }> }
) {
  try {
    const { projectId, chapterId } = await context.params

    const authCheck = await verifyProjectAccess(projectId, [
      PROJECT_ROLES.OWNER,
      PROJECT_ROLES.EDITOR,
      PROJECT_ROLES.VIEWER,
    ])

    if (!authCheck.isAuthorized) {
      return new NextResponse(authCheck.error, { status: authCheck.status })
    }

    const { searchParams } = new URL(request.url)
    const metaOnly = searchParams.get('metaOnly') === '1'

    if (metaOnly) {
      const [chapterMeta, authorInfo] = await Promise.all([
        prisma.chapter.findFirst({
          where: { id: chapterId, projectId, deletedAt: null },
          select: {
            id: true,
            title: true,
            status: true,
            updatedAt: true,
          },
        }),
        getLatestChapterAuthor(chapterId),
      ])

      if (!chapterMeta) {
        return NextResponse.json({ error: '找不到章節' }, { status: 404 })
      }

      return NextResponse.json({
        ...chapterMeta,
        ...authorInfo,
      })
    }

    const [chapter, authorInfo] = await Promise.all([
      prisma.chapter.findFirst({
        where: { id: chapterId, projectId, deletedAt: null },
      }),
      getLatestChapterAuthor(chapterId),
    ])

    if (!chapter) return new NextResponse('找不到章節', { status: 404 })

    return NextResponse.json({
      ...chapter,
      ...authorInfo,
    })
  } catch (error) {
    console.error('GET Chapter Error:', error)
    return new NextResponse('Internal Server Error', { status: 500 })
  }
}

// ✏️ 儲存：以樂觀鎖更新章節內容，避免異步存檔互相覆蓋
export async function PUT(
  request: Request,
  context: { params: Promise<{ projectId: string; chapterId: string }> }
) {
  try {
    const { projectId, chapterId } = await context.params

    const authCheck = await verifyProjectAccess(projectId, [
      PROJECT_ROLES.OWNER,
      PROJECT_ROLES.EDITOR,
    ])

    if (!authCheck.isAuthorized || !authCheck.userId) {
      return new NextResponse(authCheck.error, { status: authCheck.status })
    }

    const userId = authCheck.userId
    const body = await request.json()
    const {
      title,
      content,
      saveVersion,
      commitMsg,
      status,
      name,
      isAutoSave,
      expectedUpdatedAt,
      forceOverwrite,
      saveConflictSnapshotOnly,
    } = body

    // 衝突保留模式：僅將使用者目前畫面存成獨立 Checkpoint，完全不覆蓋主章節
    if (saveConflictSnapshotOnly === true) {
      const existing = await prisma.chapter.findFirst({
        where: { id: chapterId, projectId, deletedAt: null },
        select: { id: true },
      })

      if (!existing) {
        return NextResponse.json({ error: '找不到章節' }, { status: 404 })
      }

      const checkpoint = await prisma.checkpoint.create({
        data: {
          projectId,
          authorId: userId,
          targetType: 'CHAPTER',
          targetId: chapterId,
          content: content as never,
          name: typeof name === 'string' && name.trim() ? name.trim() : '衝突保留草稿',
          commitMsg: commitMsg || '版本衝突保留副本（未覆蓋最新版）',
          isAutoSave: false,
        },
      })

      return NextResponse.json({ success: true, checkpoint }, { status: 201 })
    }

    const hasExpectedRevision =
      expectedUpdatedAt !== undefined && expectedUpdatedAt !== null && expectedUpdatedAt !== ''
    const expectedDate = hasExpectedRevision ? parseRevisionDate(expectedUpdatedAt) : null

    if (hasExpectedRevision && !expectedDate) {
      return NextResponse.json({ error: '無效的版本時間戳記 (expectedUpdatedAt)' }, { status: 400 })
    }

    const txResult = await prisma.$transaction(async (tx) => {
      const currentChapter = await tx.chapter.findFirst({
        where: { id: chapterId, projectId, deletedAt: null },
        select: { id: true, status: true, updatedAt: true },
      })

      if (!currentChapter) {
        return { kind: 'not_found' as const }
      }

      const isFirstPublish = status === 'PUBLISHED' && currentChapter.status !== 'PUBLISHED'
      const nextUpdatedAt = nextMonotonicUpdatedAt(currentChapter.updatedAt)

      const whereClause: {
        id: string
        projectId: string
        deletedAt: null
        updatedAt?: { gte: Date; lt: Date }
      } = {
        id: chapterId,
        projectId,
        deletedAt: null,
      }

      if (expectedDate && !forceOverwrite) {
        const revisionMatch = buildRevisionMatch(expectedDate)
        if (revisionMatch) {
          whereClause.updatedAt = revisionMatch
        }
      }

      const updatedRows = await tx.chapter.updateManyAndReturn({
        where: whereClause,
        data: {
          title,
          content,
          updatedAt: nextUpdatedAt,
          ...(status && { status }),
          ...(isFirstPublish && { publishedAt: new Date() }),
        },
      })

      if (updatedRows.length === 0) {
        const latestChapter = await tx.chapter.findFirst({
          where: { id: chapterId, projectId, deletedAt: null },
          select: {
            id: true,
            title: true,
            content: true,
            status: true,
            updatedAt: true,
          },
        })

        return {
          kind: 'conflict' as const,
          latestChapter,
        }
      }

      const updatedChapter = updatedRows[0]

      if (saveVersion) {
        await tx.checkpoint.create({
          data: {
            projectId,
            authorId: userId,
            targetType: 'CHAPTER',
            targetId: chapterId,
            content: content as never,
            name: typeof name === 'string' && name.trim() ? name.trim() : null,
            commitMsg: commitMsg || '編輯器存檔',
            isAutoSave: Boolean(isAutoSave),
          },
        })

        // 手動存檔時發送協作通知
        if (!isAutoSave) {
          const [project, actor, members] = await Promise.all([
            tx.project.findUnique({ where: { id: projectId }, select: { title: true, ownerId: true } }),
            tx.user.findUnique({ where: { id: userId }, select: { name: true } }),
            tx.projectMember.findMany({ where: { projectId, deletedAt: null }, select: { userId: true } }),
          ])

          const projectName = project?.title || '未知專案'
          const actorName = actor?.name || '成員'

          const recipientIds = new Set(members.map((m) => m.userId))
          if (project?.ownerId) recipientIds.add(project.ownerId)
          recipientIds.delete(userId)

          if (recipientIds.size > 0) {
            const notifications = Array.from(recipientIds).map((recipientId) => ({
              recipientId,
              actorId: userId,
              type: 'SYSTEM' as const,
              projectId,
              targetId: chapterId,
              message: `${actorName} 為《${projectName}》的章節「${title}」儲存了新版本`,
              link: `/novel_list/${projectId}/editor/${chapterId}`,
            }))

            await tx.notification.createMany({
              data: notifications,
            })
          }
        }
      }

      if (status === 'PUBLISHED') {
        await tx.project.updateMany({
          where: {
            id: projectId,
            status: 'DRAFT',
          },
          data: {
            status: 'SERIALIZING',
          },
        })
      }

      return {
        kind: 'ok' as const,
        updatedChapter,
      }
    })

    if (txResult.kind === 'not_found') {
      return NextResponse.json({ error: '找不到章節' }, { status: 404 })
    }

    if (txResult.kind === 'conflict') {
      const authorInfo = await getLatestChapterAuthor(chapterId)
      return NextResponse.json(
        {
          error: '此章節已被其他協作者或分頁更新，已取消本次存檔以避免覆蓋。',
          code: 'VERSION_CONFLICT',
          latestChapter: txResult.latestChapter
            ? {
                ...txResult.latestChapter,
                ...authorInfo,
              }
            : null,
        },
        { status: 409 }
      )
    }

    const { updatedChapter } = txResult

    if (status) {
      // 每次章節公開狀態改變時，都重新依最早可見章節同步作品的發布狀態與日期。
      const firstPublishedChapter = await prisma.chapter.findFirst({
        where: {
          projectId,
          status: 'PUBLISHED',
          deletedAt: null,
          publishedAt: { not: null },
        },
        orderBy: { publishedAt: 'asc' },
        select: { publishedAt: true },
      })

      if (firstPublishedChapter?.publishedAt) {
        await prisma.project.update({
          where: { id: projectId },
          data: { publishedAt: firstPublishedChapter.publishedAt },
        })
      } else {
        // 沒有任何公開章節時，作品不應繼續出現在探索大廳。
        await prisma.project.update({
          where: { id: projectId },
          data: { status: 'DRAFT', publishedAt: null },
        })
      }
    }

    return NextResponse.json(updatedChapter)
  } catch (error) {
    console.error('PUT Chapter Error:', error)
    return new NextResponse('Internal Server Error', { status: 500 })
  }
}

// 🗑️ 刪除：軟刪除章節，並同步更新專案的發布狀態
export async function DELETE(
  request: Request,
  context: { params: Promise<{ projectId: string; chapterId: string }> }
) {
  try {
    const { projectId, chapterId } = await context.params

    const authCheck = await verifyProjectAccess(projectId, [
      PROJECT_ROLES.OWNER,
      PROJECT_ROLES.EDITOR,
    ])

    if (!authCheck.isAuthorized || !authCheck.userId) {
      return new NextResponse(authCheck.error, { status: authCheck.status })
    }

    const currentChapter = await prisma.chapter.findFirst({
      where: { id: chapterId, projectId, deletedAt: null },
      select: { status: true },
    })

    if (!currentChapter) {
      return new NextResponse('找不到章節或章節已刪除', { status: 404 })
    }

    await prisma.chapter.update({
      where: { id: chapterId },
      data: { deletedAt: new Date() },
    })

    // 如果刪除的是已公開章節，需要重新檢查作品狀態
    if (currentChapter.status === 'PUBLISHED') {
      const firstPublishedChapter = await prisma.chapter.findFirst({
        where: {
          projectId,
          status: 'PUBLISHED',
          deletedAt: null,
          publishedAt: { not: null },
        },
        orderBy: { publishedAt: 'asc' },
        select: { publishedAt: true },
      })

      if (firstPublishedChapter?.publishedAt) {
        await prisma.project.update({
          where: { id: projectId },
          data: { publishedAt: firstPublishedChapter.publishedAt },
        })
      } else {
        // 沒有任何公開章節時，作品退回草稿狀態
        await prisma.project.update({
          where: { id: projectId },
          data: { status: 'DRAFT', publishedAt: null },
        })
      }
    }

    return new NextResponse('章節刪除成功', { status: 200 })
  } catch (error) {
    console.error('DELETE Chapter Error:', error)
    return new NextResponse('Internal Server Error', { status: 500 })
  }
}
