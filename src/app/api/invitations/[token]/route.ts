import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

interface RouteParams {
  params: Promise<{ token: string }>;
}

/**
 * 📥 GET: 透過 Token 讀取邀請函詳細資訊，供前端渲染邀請卡面使用
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { token } = await params;

    if (!token) {
      return NextResponse.json({ error: '缺少邀請碼' }, { status: 400 });
    }

    const invitation = await prisma.projectInvitation.findUnique({
      where: { token },
      include: {
        project: {
          select: { title: true, coverUrl: true, deletedAt: true }
        },
        inviter: {
          select: { name: true, image: true } // 讓前端可以顯示是誰邀請的
        }
      }
    });

    if (!invitation || invitation.project.deletedAt) {
      return NextResponse.json({ error: '找不到此邀請連結，或對應專案已刪除' }, { status: 404 });
    }

    // 邀請連結與 QR Code 在有效期限內可重複供多人使用，僅檢查是否過期
    if (new Date() > invitation.expiresAt) {
      return NextResponse.json({ status: 'expired', error: '此邀請連結已過期' }, { status: 200 });
    }

    return NextResponse.json({
      status: 'valid',
      data: {
        projectName: invitation.project.title,
        projectCover: invitation.project.coverUrl,
        inviterName: invitation.inviter?.name || '專案擁有者',
        inviterImage: invitation.inviter?.image,
        role: invitation.role,
        expiresAt: invitation.expiresAt
      }
    }, { status: 200 });

  } catch (error) {
    console.error('🔴 [讀取邀請函失敗]:', error);
    return NextResponse.json({ error: '伺服器內部錯誤' }, { status: 500 });
  }
}