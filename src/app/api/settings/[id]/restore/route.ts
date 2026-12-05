import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { verifyProjectAccess } from '@/lib/auth-utils';
import { PROJECT_ROLES } from '@/lib/roles';
import { generateEmbedding, buildEmbeddingText } from '@/lib/embedding';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;

    const entity = await prisma.settingEntity.findFirst({
      where: { id, deletedAt: null }
    });

    if (!entity) {
      return NextResponse.json({ error: '找不到該設定項目' }, { status: 404 });
    }

    // 僅限擁有者與編輯者可以還原設定
    const auth = await verifyProjectAccess(entity.projectId, [
      PROJECT_ROLES.OWNER,
      PROJECT_ROLES.EDITOR
    ]);
    if (!auth.isAuthorized || !auth.userId) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const currentUserId = auth.userId;

    const body = await request.json();
    const incomingTimestamp = body.timestamp;
    if (!incomingTimestamp) {
      return NextResponse.json({ error: '缺少時間戳記參數' }, { status: 400 });
    }    

    const content = (entity.content as any) || {};
    const rawVersions = Array.isArray(content.versions) ? content.versions : [];

    // 1. 全字串安全比對找出目標快照
    const targetVersion = rawVersions.find((v: any) => String(v.timestamp || v.id) === String(incomingTimestamp));

    if (!targetVersion || !targetVersion.content) {
      return NextResponse.json({ error: '還原失敗：找不到符合的版本快照' }, { status: 422 });
    }

    // 🌟 2. 關鍵修正：確保提取出來的快照是純粹的表單欄位，絕不夾帶舊的 versions 與時間戳
    const { versions: _ignore, updatedAt: _u, createdAt: _c, deletedAt: _d, ...pureSnapshotData } = targetVersion.content;

    // 🌟 確保還原後的 formType 與 category 明確存在
    const restoredFormType = 
      pureSnapshotData.formType || 
      targetVersion.formType || 
      content.formType || 
      "custom";

    // 🌟 3. 對所有歷史版本做一次深度清洗，確保每個快照內部沒有 versions，並保留最新 20 筆
    const sanitizedVersions = rawVersions
      .map((v: any) => {
        if (!v || typeof v !== 'object') return null;
        const cleanV = { ...v };
        if (cleanV.content && typeof cleanV.content === 'object') {
          const { versions: _, ...cleanInnerContent } = cleanV.content;
          cleanV.content = cleanInnerContent;
        }
        return cleanV;
      })
      .filter(Boolean)
      .slice(-20);

    // 4. 打包要還原的完整 JSON 欄位（主體變回過去，並保留乾淨歷史鏈）
    const restoredContent = {
      ...pureSnapshotData,
      formType: restoredFormType,
      versions: sanitizedVersions
    };

    const targetTitle = targetVersion.name || entity.title;

    // 5. 🚀 同步更新外層 title 與內部的 content
    let updatedEntity = await prisma.settingEntity.update({
      where: { id },
      data: {
        title: targetTitle,
        content: JSON.parse(JSON.stringify(restoredContent)),
        updatedAt: new Date()
      }
    });

    // 🌟 6. AI 向量化同步（確保還原後 AI 檢索到的世界觀文本一致）
    try {
      const embeddingText = buildEmbeddingText(targetTitle, restoredContent);
      if (embeddingText && embeddingText.length > 5) {
        const vector = await generateEmbedding(embeddingText);
        if (vector && vector.length === 1024) {
          const vectorJsonString = JSON.stringify(vector);
          await prisma.$executeRaw`
            UPDATE "setting_entities" 
            SET "embedding" = ${vectorJsonString}::vector
            WHERE "id" = ${id}::uuid
          `;
          const refreshed = await prisma.settingEntity.findUnique({ where: { id } });
          if (refreshed) updatedEntity = refreshed;
        }
      }
    } catch (e) {
      console.warn("⚠️ 還原後 AI 向量化更新跳過:", e);
    }

    // 7. 發送還原通知
    const [project, actor, members] = await Promise.all([
      prisma.project.findUnique({ where: { id: entity.projectId }, select: { title: true, ownerId: true } }),
      prisma.user.findUnique({ where: { id: currentUserId }, select: { name: true } }),
      prisma.projectMember.findMany({ where: { projectId: entity.projectId, deletedAt: null }, select: { userId: true } })
    ]);

    const projectName = project?.title || '未知專案';
    const actorName = actor?.name || '某人';
    const settingName = updatedEntity.title || '未知設定';
    const versionDisplayName = targetVersion.versionName || targetVersion.name || new Date(Number(incomingTimestamp)).toLocaleString();

    const recipientIds = new Set(members.map(m => m.userId));
    if (project?.ownerId) recipientIds.add(project.ownerId);
    recipientIds.delete(currentUserId);

    if (recipientIds.size > 0) {
      const notifications = Array.from(recipientIds).map(userId => ({
        recipientId: userId,
        actorId: currentUserId,
        type: 'SYSTEM' as const,
        projectId: entity.projectId,
        targetId: id,
        message: `⚠️ ${actorName} 將《${projectName}》的設定「${settingName}」還原至歷史版本：「${versionDisplayName}」`,
        link: `/novel_list/${entity.projectId}/settings`
      }));

      await prisma.notification.createMany({ data: notifications });
    }

    console.log(`🎉 [還原後端] 項目「${updatedEntity.title}」已安全還原成功！`);
    return NextResponse.json(updatedEntity, { status: 200 });

  } catch (error) {
    console.error('🔴 還原後端崩潰:', error);
    return NextResponse.json({ error: '伺服器內部還原程序異常' }, { status: 500 });
  }
}