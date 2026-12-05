import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth/config';
import prisma from '@/lib/prisma';

/**
 * 📥 POST: 接受專案邀請並加入成為成員（同一個邀請連結 / QR Code 在有效期限內可重複供多人使用）
 */
export async function POST(request: NextRequest) {
  try {
    // 驗證登入狀態，必須登入才能接受邀請
    const session = await getServerSession(authOptions);
    if (!session || !session.user || !session.user.email) {
      return NextResponse.json({ error: '請先登入系統才能接受邀請' }, { status: 401 });
    }

    const body = await request.json();
    const { token } = body;

    if (!token) {
      return NextResponse.json({ error: '缺少邀請碼 (Token)' }, { status: 400 });
    }

    const invitation = await prisma.projectInvitation.findUnique({
      where: { token },
      include: {
        project: {
          select: { id: true, title: true, ownerId: true, deletedAt: true }
        }
      }
    });

    // 無效與過期防禦（不因單人使用而作廢，效期內可重複邀請多人）
    if (!invitation || invitation.project.deletedAt) {
      return NextResponse.json({ error: '無效的邀請連結，或對應專案已刪除' }, { status: 404 });
    }

    if (new Date() > invitation.expiresAt) {
      return NextResponse.json({ error: '此邀請連結已過期失效' }, { status: 403 });
    }

    // 取得目前操作者的 User ID
    const user = await prisma.user.findUnique({ where: { email: session.user.email } });
    if (!user) {
      return NextResponse.json({ error: '找不到您的使用者資料' }, { status: 404 });
    }

    // 若為專案擁有者，直接導向該專案頁面
    if (invitation.project.ownerId === user.id) {
      return NextResponse.json({
        message: '您已經是此專案的擁有者！即將為您導向專案...',
        projectId: invitation.projectId
      }, { status: 200 });
    }

    // 檢查使用者是否已為該專案成員（若先前被軟刪除則恢復資格）
    const existingMember = await prisma.projectMember.findUnique({
      where: {
        projectId_userId: {
          projectId: invitation.projectId,
          userId: user.id
        }
      }
    });

    if (existingMember && !existingMember.deletedAt) {
      return NextResponse.json({
        message: '您已經是此專案的成員了！即將為您導向專案...',
        projectId: invitation.projectId
      }, { status: 200 });
    }

    if (existingMember && existingMember.deletedAt) {
      await prisma.projectMember.update({
        where: { id: existingMember.id },
        data: {
          deletedAt: null,
          role: invitation.role,
        }
      });
    } else {
      try {
        await prisma.projectMember.create({
          data: {
            projectId: invitation.projectId,
            userId: user.id,
            role: invitation.role,
          }
        });
      } catch (createError: unknown) {
        // 併發重複點擊同一連結時，若已建立成功直接視為已加入
        const prismaError = createError as { code?: string };
        if (prismaError?.code === 'P2002') {
          return NextResponse.json({
            message: '您已經是此專案的成員了！即將為您導向專案...',
            projectId: invitation.projectId
          }, { status: 200 });
        }
        throw createError;
      }
    }

    console.log(`🎉 [邀請系統] 使用者 ${user.name} 已成功加入專案 ${invitation.project.title}，身分：${invitation.role}`);

    return NextResponse.json({
      success: true,
      message: `成功加入專案「${invitation.project.title}」！`,
      projectId: invitation.projectId
    }, { status: 200 });

  } catch (error) {
    console.error('🔴 [接受邀請失敗]:', error);
    return NextResponse.json({ error: '系統處理邀請時發生錯誤' }, { status: 500 });
  }
}
