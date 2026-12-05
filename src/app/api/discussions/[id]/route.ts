import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { handleApiError } from '@/lib/ErrorHandler';
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth/config";
import { verifyProjectAccess } from "@/lib/auth-utils";
import { PROJECT_ROLES } from "@/lib/roles";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function stripHtmlTags(html: string): string {
    return html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user?.id) {
            return NextResponse.json({ status: "error", message: "未授權，請先登入" }, { status: 401 });
        }
        
        const resolvedParams = await params;
        const messageId = resolvedParams.id;
        const body = await request.json();
        const plainText = typeof body.content === 'string' ? stripHtmlTags(body.content) : '';

        if (!plainText) {
            return NextResponse.json({ status: "error", message: "編輯失敗：留言內容不能為空" }, { status: 400 });
        }

        const existingMessage = await prisma.projectMessages.findUnique({
            where: { id: messageId },
            select: {
              authorId: true, 
              mentions: true, 
              projectId: true, 
              channelId: true
            }
        });

        if (!existingMessage) {
            return NextResponse.json({ status: "error", message: "找不到該則留言" }, { status: 404 });
        }

        // 確認使用者仍是該專案有效成員
        const access = await verifyProjectAccess(existingMessage.projectId, [
            PROJECT_ROLES.OWNER,
            PROJECT_ROLES.EDITOR,
            PROJECT_ROLES.VIEWER,
        ]);
        if (!access.isAuthorized) {
            return NextResponse.json({ status: "error", message: "Forbidden: 您已無權限存取此專案" }, { status: 403 });
        }

        // 只有留言者本人可以修改留言
        if (existingMessage.authorId !== session.user.id) {
            return NextResponse.json({ status: "error", message: "Forbidden: 只能編輯自己的留言" }, { status: 403 });
        }

        let finalMentions: string[] | undefined = undefined;
        let projectTitle = '專案';

        if (Array.isArray(body.mentions)) {
            const [project, allMembers] = await Promise.all([
                prisma.project.findFirst({
                    where: { id: existingMessage.projectId, deletedAt: null },
                    select: { title: true, ownerId: true },
                }),
                prisma.projectMember.findMany({
                    where: { projectId: existingMessage.projectId, deletedAt: null },
                    select: { userId: true },
                }),
            ]);
            projectTitle = project?.title || '專案';

            const allowedMemberIds = new Set<string>(allMembers.map((m) => m.userId));
            if (project?.ownerId) allowedMemberIds.add(project.ownerId);

            const rawMentions: string[] = body.mentions.filter(
                (m: unknown): m is string => typeof m === 'string'
            );

            if (rawMentions.includes('ALL')) {
                finalMentions = Array.from(allowedMemberIds);
            } else {
                finalMentions = Array.from(
                    new Set(rawMentions.filter((id) => allowedMemberIds.has(id)))
                );
            }
        }

        const dataToUpdate: { content: string; mentions?: string[] } = { content: body.content };
        if (finalMentions !== undefined) {
            dataToUpdate.mentions = finalMentions;
        }
        
        const updatedMessage = await prisma.projectMessages.update({
            where: { id: messageId },
            data: dataToUpdate
        });

        // 執行差異比對，發送通知給新標記的專案成員
        if (finalMentions) {
            const oldMentions = (existingMessage.mentions as string[]) || [];
            const newlyAddedMentions = finalMentions.filter(
                (id: string) => !oldMentions.includes(id) && id !== session.user.id
            );

            if (newlyAddedMentions.length > 0) {
                const actor = await prisma.user.findUnique({
                    where: { id: session.user.id },
                    select: { name: true }
                });

                const actorName = actor?.name || '某人';
                const isChapter = existingMessage.channelId !== 'general' && UUID_REGEX.test(existingMessage.channelId);
                const linkUrl = isChapter 
                    ? `/novel_list/${existingMessage.projectId}/editor/${existingMessage.channelId}`
                    : `/discussions?novelId=${existingMessage.projectId}&channelId=general`;

                const notificationsToCreate = newlyAddedMentions.map((recipientId: string) => ({
                    recipientId: recipientId,
                    actorId: session.user.id,
                    type: 'MENTION' as const,
                    projectId: existingMessage.projectId,
                    targetId: updatedMessage.id,
                    message: `${actorName} 在《${projectTitle}》編輯留言時提到了你`,
                    link: linkUrl
                }));

                await prisma.notification.createMany({
                    data: notificationsToCreate
                });
            }
        }

        return NextResponse.json({ status: "success", message: '留言編輯成功', data: updatedMessage }, { status: 200 });

    } catch (error) {
        return handleApiError(error, "編輯留言過程發生錯誤");
    }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user?.id) {
            return NextResponse.json({ status: "error", message: "未授權，請先登入" }, { status: 401 });
        }
        
        const resolvedParams = await params;
        const messageId = resolvedParams.id;

        const existingMessage = await prisma.projectMessages.findUnique({
            where: { id: messageId },
            select: { authorId: true, projectId: true }
        });
        if (!existingMessage) {
            return NextResponse.json({ status: "error", message: "找不到該則留言" }, { status: 404 });
        }

        const access = await verifyProjectAccess(existingMessage.projectId, [
            PROJECT_ROLES.OWNER,
            PROJECT_ROLES.EDITOR,
            PROJECT_ROLES.VIEWER,
        ]);
        if (!access.isAuthorized) {
            return NextResponse.json({ status: "error", message: "Forbidden: 您無權限存取此專案" }, { status: 403 });
        }

        const isAllowedToDelete =
            existingMessage.authorId === session.user.id || access.role === 'OWNER';

        if (!isAllowedToDelete) {
            return NextResponse.json({ status: "error", message: "Forbidden: 只有本人或管理員可以刪除留言" }, { status: 403 });
        }

        await prisma.$transaction(async (tx) => {
            await tx.projectMessages.updateMany({
                where: { referencedMessageId: messageId },
                data: { referencedMessageId: null }
            });
            await tx.projectMessages.delete({
                where: { id: messageId }
            });
        });

        return NextResponse.json({ status: "success", message: '留言刪除成功' }, { status: 200 });

    } catch (error) {
        return handleApiError(error, "刪除留言過程發生錯誤");
    }
}
