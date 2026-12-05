import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth/config'
import prisma from '@/lib/prisma'

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params

    const [publicProject, session] = await Promise.all([
      prisma.project.findFirst({
        where: {
          id: id,
          status: { in: ['SERIALIZING', 'COMPLETED'] },
          deletedAt: null,
        },
        select: {
          id: true,
          ownerId: true,
          title: true,
          description: true,
          tags: true,
          status: true,
          coverUrl: true,
          viewCount: true,
          publishedAt: true,
          createdAt: true,
          owner: {
            select: { name: true, image: true },
          },
          chapters: {
            where: {
              status: 'PUBLISHED',
              deletedAt: null,
            },
            select: {
              id: true,
              title: true,
              publishedAt: true,
              orderIndex: true,
            },
            orderBy: [
              { orderIndex: 'asc' },
              { createdAt: 'asc' },
            ],
          },
        },
      }),
      getServerSession(authOptions),
    ])

    if (!publicProject) {
      return new NextResponse('找不到該部公開作品', { status: 404 })
    }

    const sessionUserId = (session?.user as { id?: string } | undefined)?.id
    const { ownerId, ...safeProject } = publicProject

    return NextResponse.json({
      ...safeProject,
      isOwner: Boolean(sessionUserId && sessionUserId === ownerId),
    })
  } catch (error) {
    console.error('Public Project Detail GET Error:', error)
    return new NextResponse('Internal Server Error', { status: 500 })
  }
}
