import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth/config';
import prisma from '@/lib/prisma';

interface RouteParams {
  params: Promise<{ token: string }>;
}

/**
 * 📥 GET: 透過 Token 讀取邀請函詳細資訊，供前端渲染邀請卡面使用
 * 若目前登入者已是該專案擁有者或有效成員，直接標記 alreadyMember 供前端自動跳轉專案頁
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { token } = await params;

    if (!token) {
      return NextResponse.json({ error: '缺少邀請碼' }, { status: 400 });
    }

    const [invitation, session] = await Promise.all([
      prisma.projectInvitation.findUnique({
        where: { token },
        include: {
          project: {
            select: { title: true, coverUrl: true, ownerId: true, deletedAt: true },
          },
          inviter: {
            select: { name: true, image: true },
          },
        },
      }),
      getServerSession(authOptions),
    ]);

    if (!invitation || invitation.project.deletedAt) {
      return NextResponse.json({ error: '找不到此邀請連結，或對應專案已刪除' }, { status: 404 });
    }

    // 邀請連結與 QR Code 在有效期限內可重複供多人使用，僅檢查是否過期
    if (new Date() > invitation.expiresAt) {
      return NextResponse.json({ status: 'expired', error: '此邀請連結已過期' }, { status: 200 });
    }

    let alreadyMember = false;
    if (session?.user?.email) {
      const currentUser = await prisma.user.findUnique({
        where: { email: session.user.email },
        select: { id: true },
      });

      if (currentUser) {
        if (invitation.project.ownerId === currentUser.id) {
          alreadyMember = true;
        } else {
          const membership = await prisma.projectMember.findUnique({
            where: {
              projectId_userId: {
                projectId: invitation.projectId,
                userId: currentUser.id,
              },
            },
            select: { deletedAt: true },
          });
          if (membership && !membership.deletedAt) {
            alreadyMember = true;
          }
        }
      }
    }

    return NextResponse.json(
      {
        status: 'valid',
        data: {
          projectName: invitation.project.title,
          projectCover: invitation.project.coverUrl,
          inviterName: invitation.inviter?.name || '專案擁有者',
          inviterImage: invitation.inviter?.image,
          role: invitation.role,
          expiresAt: invitation.expiresAt,
          alreadyMember,
          ...(alreadyMember ? { projectId: invitation.projectId } : {}),
        },
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('🔴 [讀取邀請函失敗]:', error);
    return NextResponse.json({ error: '伺服器內部錯誤' }, { status: 500 });
  }
}
