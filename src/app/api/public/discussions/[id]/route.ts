import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { handleApiError } from '@/lib/ErrorHandler';
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth/config";

function stripHtmlTags(html: string): string {
    return html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

// 編輯公開留言 (PUT)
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
            select: { authorId: true, channelId: true }
        });

        if (!existingMessage || !existingMessage.channelId.startsWith('explore')) {
            return NextResponse.json({ status: "error", message: "找不到該則公開留言" }, { status: 404 });
        }

        if (existingMessage.authorId !== session.user.id) {
            return NextResponse.json({ status: "error", message: "Forbidden: 只能編輯自己的留言" }, { status: 403 });
        }

        const updatedMessage = await prisma.projectMessages.update({
            where: { id: messageId },
            data: { content: body.content }
        });

        return NextResponse.json({ status: "success", message: '留言編輯成功', data: updatedMessage }, { status: 200 });

    } catch (error) {
        return handleApiError(error, "編輯公開留言發生錯誤");
    }
}

// 刪除公開留言 (DELETE)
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
            select: { authorId: true, projectId: true, channelId: true }
        });

        if (!existingMessage || !existingMessage.channelId.startsWith('explore')) {
            return NextResponse.json({ status: "error", message: "找不到該則公開留言" }, { status: 404 });
        }

        let isAllowedToDelete = false;

        if (existingMessage.authorId === session.user.id) {
            isAllowedToDelete = true;
        } else {
            const [project, projectMember] = await Promise.all([
                prisma.project.findFirst({
                    where: { id: existingMessage.projectId, deletedAt: null },
                    select: { ownerId: true }
                }),
                prisma.projectMember.findUnique({
                    where: {
                        projectId_userId: {
                            projectId: existingMessage.projectId,
                            userId: session.user.id
                        }
                    },
                    select: { role: true, deletedAt: true }
                })
            ]);

            if (
                project?.ownerId === session.user.id ||
                (projectMember && !projectMember.deletedAt && projectMember.role?.toUpperCase() === 'OWNER')
            ) {
                isAllowedToDelete = true;
            }
        }

        if (!isAllowedToDelete) {
            return NextResponse.json({ status: "error", message: "Forbidden: 只有本人或作品管理員可以刪除留言" }, { status: 403 });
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
        return handleApiError(error, "刪除公開留言發生錯誤");
    }
}
