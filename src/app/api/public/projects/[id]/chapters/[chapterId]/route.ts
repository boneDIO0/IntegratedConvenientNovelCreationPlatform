import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth/config'
import prisma from '@/lib/prisma'

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; chapterId: string }> }
) {
  try {
    const { id, chapterId } = await context.params

    const [chapter, session] = await Promise.all([
      prisma.chapter.findFirst({
        where: {
          id: chapterId,
          projectId: id,
          status: 'PUBLISHED',
          deletedAt: null,
          project: {
            status: { in: ['SERIALIZING', 'COMPLETED'] },
            deletedAt: null,
          },
        },
        select: {
          title: true,
          content: true,
          publishedAt: true,
          project: {
            select: {
              title: true,
              ownerId: true,
            },
          },
        },
      }),
      getServerSession(authOptions),
    ])

    if (!chapter) {
      return new NextResponse('找不到該章節或尚未公開', { status: 404 })
    }

    const sessionUserId = (session?.user as { id?: string } | undefined)?.id
    const isOwner = Boolean(sessionUserId && sessionUserId === chapter.project.ownerId)

    return NextResponse.json({
      title: chapter.title,
      content: chapter.content,
      publishedAt: chapter.publishedAt,
      project: {
        title: chapter.project.title,
      },
      isOwner,
    })
  } catch (error) {
    console.error('Public Chapter GET Error:', error)
    return new NextResponse('Internal Server Error', { status: 500 })
  }
}
