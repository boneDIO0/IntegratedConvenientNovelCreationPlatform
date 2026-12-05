import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { handleApiError } from '@/lib/ErrorHandler';
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth/config";
import { verifyProjectAccess } from "@/lib/auth-utils";
import { PROJECT_ROLES } from "@/lib/roles";
import { rateLimiter } from '@/lib/rate-limit';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function stripHtmlTags(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

// 讀取留言 (GET)
export async function GET(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ status: "error", message: "未授權，請先登入" }, { status: 401 });
    }
    
    const { searchParams } = new URL(request.url);
    const projectId = searchParams.get('projectId');
    const channelId = searchParams.get('channelId') || 'general';

    if (!projectId || projectId === 'undefined' || projectId === 'null') {
      return NextResponse.json({ status: "error", message: "缺少有效的小說 ID" }, { status: 400 });
    }

    const access = await verifyProjectAccess(projectId, [
      PROJECT_ROLES.OWNER, 
      PROJECT_ROLES.EDITOR, 
      PROJECT_ROLES.VIEWER
    ]);
    if (!access.isAuthorized) {
      return NextResponse.json({ status: "error", message: "無權限查看此專案的留言" }, { status: 403 });
    }

    const isChapterUuid = channelId !== 'general' && UUID_REGEX.test(channelId);

    const [messages, project, chapter] = await Promise.all([
      prisma.projectMessages.findMany({
        where: { projectId: projectId, channelId: channelId },
        orderBy: { createdAt: 'asc' }, 
        include: {
          users: { select: { name: true, image: true } },
          projectMessages: { 
            select: {
              id: true,
              content: true,
              users: { select: { name: true } }
            }
          }
        }
      }),
      prisma.project.findFirst({
        where: { id: projectId, deletedAt: null },
        select: { title: true }
      }),
      isChapterUuid
        ? prisma.chapter.findFirst({
            where: { id: channelId, projectId: projectId, deletedAt: null },
            select: { title: true }
          })
        : Promise.resolve(null)
    ]);

    return NextResponse.json({ 
      status: "success", 
      data: messages,
      meta: {
        projectTitle: project?.title || '未知作品',
        chapterTitle: chapter?.title || null,
        currentUserRole: access.role || 'VIEWER',
      }
    }, { status: 200 });
  } catch (error) {
    return handleApiError(error, "讀取留言過程發生錯誤");
  }
}

// 新增留言 (POST)
export async function POST(request: Request) {
  try {
    const rateLimitResult = await rateLimiter(request, {
      limit: 10,
      windowSeconds: 60
    });

    if (!rateLimitResult.success) {
      return NextResponse.json(
        { 
          status: "error", 
          message: `發言太頻繁，請休息 ${rateLimitResult.resetTime} 秒後再試。` 
        }, 
        { status: 429 }
      );
    }

    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ status: "error", message: "未授權，請先登入" }, { status: 401 });
    }

    const body = await request.json();
    const targetChannelId = typeof body.channelId === 'string' && body.channelId.trim() ? body.channelId.trim() : 'general';
    const plainText = typeof body.content === 'string' ? stripHtmlTags(body.content) : '';

    if (!plainText || !body.projectId) {
      return NextResponse.json(
        { status: "error", message: "留言失敗：內容不能為空或缺少必要資訊" },
        { status: 400 }
      );
    }

    const access = await verifyProjectAccess(body.projectId, [
      PROJECT_ROLES.OWNER, 
      PROJECT_ROLES.EDITOR, 
      PROJECT_ROLES.VIEWER
    ]);
    if (!access.isAuthorized) {
      return NextResponse.json({ status: "error", message: "無權限在此專案留言" }, { status: 403 });
    }

    // 驗證 referencedMessageId 必須屬於同專案與同頻道，防止跨專案/跨頻道外洩訊息
    let safeReferencedMessageId: string | null = null;
    if (body.referencedMessageId) {
      const refMsg = await prisma.projectMessages.findFirst({
        where: {
          id: body.referencedMessageId,
          projectId: body.projectId,
          channelId: targetChannelId,
        },
        select: { id: true },
      });
      if (!refMsg) {
        return NextResponse.json(
          { status: "error", message: "引用的回覆訊息不存在或不屬於此討論頻道" },
          { status: 400 }
        );
      }
      safeReferencedMessageId = refMsg.id;
    }

    // 撈取此專案有效成員名單，嚴格過濾 @mentions 避免濫發通知給非成員
    const [project, allMembers] = await Promise.all([
      prisma.project.findFirst({
        where: { id: body.projectId, deletedAt: null },
        select: { title: true, ownerId: true },
      }),
      prisma.projectMember.findMany({
        where: { projectId: body.projectId, deletedAt: null },
        select: { userId: true },
      }),
    ]);

    const allowedMemberIds = new Set<string>(allMembers.map((m) => m.userId));
    if (project?.ownerId) allowedMemberIds.add(project.ownerId);

    const rawMentions: string[] = Array.isArray(body.mentions)
      ? body.mentions.filter((m: unknown): m is string => typeof m === 'string')
      : [];

    let finalMentions: string[] = [];
    if (rawMentions.includes('ALL')) {
      finalMentions = Array.from(allowedMemberIds);
    } else {
      finalMentions = Array.from(new Set(rawMentions.filter((id) => allowedMemberIds.has(id))));
    }

    const newMessage = await prisma.projectMessages.create({
      data: {
        content: body.content,
        projectId: body.projectId,
        authorId: session.user.id,
        channelId: targetChannelId,
        referencedMessageId: safeReferencedMessageId,
        mentions: finalMentions,
      }
    });

    const targetRecipientIds = finalMentions.filter((id) => id !== session.user.id);

    if (targetRecipientIds.length > 0) {
      const actor = await prisma.user.findUnique({
        where: { id: session.user.id },
        select: { name: true },
      });

      const projectName = project?.title || '專案';
      const actorName = actor?.name || '某人';

      const isChapter = targetChannelId !== 'general' && UUID_REGEX.test(targetChannelId);
      const linkUrl = isChapter
        ? `/novel_list/${body.projectId}/editor/${targetChannelId}`
        : `/discussions?novelId=${body.projectId}&channelId=general`;

      const previewSnippet = plainText.length > 80 ? `${plainText.slice(0, 80)}…` : plainText;

      const notificationsToCreate = targetRecipientIds.map((recipientId: string) => ({
        recipientId: recipientId,
        actorId: session.user.id,
        type: 'MENTION' as const,
        projectId: body.projectId,
        targetId: newMessage.id,
        message: `${actorName} 在《${projectName}》的討論區提到了你：「${previewSnippet}」`,
        link: linkUrl
      }));

      await prisma.notification.createMany({
        data: notificationsToCreate
      });
    }

    return NextResponse.json(
      { status: "success", message: "成功留言", data: newMessage },
      { status: 201 }
    );

  } catch (error) {
    return handleApiError(error, "新增留言過程發生錯誤");
  }
}
