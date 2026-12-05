import { after, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { generateEmbedding, buildEmbeddingText } from '@/lib/embedding'; 
import { verifyProjectAccess } from '@/lib/auth-utils';
import { PROJECT_ROLES } from '@/lib/roles';
import { buildRevisionMatch, nextMonotonicUpdatedAt, parseRevisionDate } from '@/lib/optimistic-lock';

interface RouteParams {
  params: Promise<{ id: string }>;
}

// ==========================================
// 🔍 GET 請求：取得指定設定項目
// ==========================================
export async function GET(request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;

    const settingEntity = await prisma.settingEntity.findUnique({
      where: { id },
    });

    if (!settingEntity) {
      return NextResponse.json({ error: '找不到該設定項目' }, { status: 404 });
    }

    const auth = await verifyProjectAccess(settingEntity.projectId, [
      PROJECT_ROLES.OWNER,
      PROJECT_ROLES.EDITOR,
      PROJECT_ROLES.VIEWER
    ]);
    if (!auth.isAuthorized) return NextResponse.json({ error: auth.error }, { status: auth.status });

    if (settingEntity.deletedAt) {
      return NextResponse.json({ error: '該設定項目已被軟刪除' }, { status: 410 });
    }

    return NextResponse.json(settingEntity, { status: 200 });
  } catch (error) {
    console.error(`GET 設定錯誤:`, error);
    return NextResponse.json({ error: '無法取得設定資料' }, { status: 500 });
  }
}

// ==========================================
// 📝 PUT 請求：更新設定項目（自動建立乾淨的歷史快照）
// ==========================================
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;

    // 1. 先撈出目前資料庫的舊資料做歷史備份
    const oldEntity = await prisma.settingEntity.findUnique({
      where: { id },
      select: { projectId: true, content: true, title: true, updatedAt: true, deletedAt: true }
    });

    if (!oldEntity) {
      return NextResponse.json({ error: '找不到該設定項目' }, { status: 404 });
    }
    
    const auth = await verifyProjectAccess(oldEntity.projectId, [
      PROJECT_ROLES.OWNER,
      PROJECT_ROLES.EDITOR
    ]);
    if (!auth.isAuthorized || !auth.userId) return NextResponse.json({ error: auth.error }, { status: auth.status });

    if (oldEntity.deletedAt) {
      return NextResponse.json({ error: '該設定項目已被刪除' }, { status: 410 });
    }

    const currentUserId = auth.userId;
    const currentUser = await prisma.user.findUnique({
      where: { id: currentUserId },
      select: { name: true, image: true }
    });
    const authorName = currentUser?.name || '未知寫手';
    const authorImage = currentUser?.image || null;

    const body = await request.json();
    console.log("📥 [時光機後端] 收到前端原始 Body 欄位:", Object.keys(body));

    // 2. 基礎解構：將不屬於 content 的控制欄位完整抽離
    const { 
      id: _frontendId, 
      name, 
      title: _passedTitle, 
      category: passedCategory, 
      formType: passedFormType,
      saveVersion, 
      versionName, 
      versions: _bodyVersions,
      expectedUpdatedAt,
      ...restData 
    } = body;

    const hasExpectedRevision =
      expectedUpdatedAt !== undefined && expectedUpdatedAt !== null && expectedUpdatedAt !== '';
    const clientExpectedDate = hasExpectedRevision ? parseRevisionDate(expectedUpdatedAt) : null;
    if (hasExpectedRevision && !clientExpectedDate) {
      return NextResponse.json({ error: '無效的版本時間戳記 (expectedUpdatedAt)' }, { status: 400 });
    }

    // 🌟 撈出真正的自訂屬性表單資料
    let pureFormFields: Record<string, any> = {};
    if (restData.content && typeof restData.content === 'object') {
      pureFormFields = restData.content;
    } else {
      pureFormFields = restData;
    }

    // 徹底剝離可能殘留的舊 versions、formType、單數 title 與資料庫時間戳（避免污染樂觀鎖 updatedAt）
    const { 
      versions: _fieldsIv, 
      formType: _innerFormType, 
      title: _contentTitle, 
      updatedAt: _staleUpdatedAt,
      createdAt: _staleCreatedAt,
      deletedAt: _staleDeletedAt,
      ...cleanFormFields 
    } = pureFormFields as any;

    const targetName = name || _passedTitle || oldEntity.title || "未命名設定";

    // 🌟 核心修正 1：優先取明確的 formType，確保不會被 category: "custom" 覆蓋短路
    const determinedFormType = 
      passedFormType || 
      pureFormFields.formType || 
      (passedCategory && !['custom'].includes(passedCategory) ? passedCategory : 'custom');

    // 🌟 核心修正 2：乾淨處理 titles 稱號陣列
    let cleanTitles: string[] = [];
    const rawTitles = cleanFormFields.titles || (Array.isArray(body.titles) ? body.titles : []);
    if (Array.isArray(rawTitles)) {
      cleanTitles = rawTitles
        .map((t: any) => String(t).trim())
        .filter(t => t !== '' && t !== targetName);
    }

    // 封裝成要存入資料庫 content 欄位的終極主體
    const finalContent: Record<string, any> = {
      ...cleanFormFields,
      titles: cleanTitles,
      category: passedCategory || cleanFormFields.category || "custom",
      formType: determinedFormType,
    };

    // 確保單數 title、versions 與系統時間戳徹底從 content 移除
    delete finalContent.title;
    delete finalContent.versions;
    delete finalContent.updatedAt;
    delete finalContent.createdAt;
    delete finalContent.deletedAt;

    // 🌟 核心修正 3：深層清洗過往膨脹的歷史快照，並限制保留最近 20 筆
    const oldContent = (oldEntity.content as any) || {};
    let currentVersions: any[] = [];

    if (Array.isArray(oldContent.versions)) {
      currentVersions = oldContent.versions
        .map((v: any) => {
          if (!v || typeof v !== 'object') return null;
          const cleanV = { ...v };
          if (cleanV.content && typeof cleanV.content === 'object') {
            const { versions: _nestedVersions, ...sanitizedContent } = cleanV.content;
            cleanV.content = sanitizedContent;
          }
          return cleanV;
        })
        .filter(Boolean)
        .slice(-20); // 🔒 保證最多只保留最新 20 個版本，杜絕資料庫無限制膨脹
    }

    // 3. 判斷是否需要建立新歷史版本
    const shouldSaveVersion = saveVersion === true || saveVersion === 'true' || currentVersions.length === 0;

    if (shouldSaveVersion) {
      // 深度拷貝當前純淨內容，絕對不能有 versions
      const backupContent = JSON.parse(JSON.stringify(finalContent));

      currentVersions.push({
        timestamp: Date.now(),
        name: targetName,
        versionName: versionName || null,
        authorId: currentUserId,
        authorName: authorName,
        authorImage: authorImage,
        content: backupContent 
      });
      console.log(`✅ [時光機後端] 已將本次最新改動寫入歷史快照。目前版本總數: ${currentVersions.length}`);
    }

    // 打包最新內容與完整的版本鏈（只有最外層擁有 versions）
    const contentToSave = {
      ...finalContent,
      versions: currentVersions
    };

    const revisionBaseline = clientExpectedDate ?? oldEntity.updatedAt;
    const updatedAt = nextMonotonicUpdatedAt(oldEntity.updatedAt);
    const previousRevision = buildRevisionMatch(revisionBaseline);
    const [updatedEntity] = await prisma.settingEntity.updateManyAndReturn({
      where: { id, updatedAt: previousRevision, deletedAt: null },
      data: {
        title: targetName,
        content: contentToSave,
        updatedAt,
      },
    });

    if (!updatedEntity) {
      return NextResponse.json(
        {
          error: '此設定已被其他協作者或分頁更新或刪除。請先保留此次編輯，再重新載入最新資料。',
          code: 'VERSION_CONFLICT',
        },
        { status: 409 },
      );
    }

    after(async () => {
      try {
        const embeddingText = buildEmbeddingText(targetName, finalContent);
        const needsEmbedding = embeddingText.length > 5;
        const vector = needsEmbedding ? await generateEmbedding(embeddingText) : [];
        if (needsEmbedding && vector.length !== 1024) return;

        const embedding = needsEmbedding ? JSON.stringify(vector) : null;
        await prisma.$executeRaw`
          UPDATE "setting_entities"
          SET "embedding" = ${embedding}::vector
          WHERE "id" = ${id}::uuid AND "updated_at" = ${updatedAt} AND "deleted_at" IS NULL
        `;
      } catch {
        console.warn("設定已儲存，但向量索引更新失敗");
      }
    });

    if (shouldSaveVersion && versionName) {
      after(async () => {
        try {
          const [project, members] = await Promise.all([
            prisma.project.findUnique({ where: { id: oldEntity.projectId }, select: { title: true, ownerId: true } }),
            prisma.projectMember.findMany({ where: { projectId: oldEntity.projectId, deletedAt: null }, select: { userId: true } }),
          ]);

          const recipientIds = new Set(members.map(member => member.userId));
          if (project?.ownerId) recipientIds.add(project.ownerId);
          recipientIds.delete(currentUserId);
          if (recipientIds.size === 0) return;

          await prisma.notification.createMany({
            data: Array.from(recipientIds, recipientId => ({
              recipientId,
              actorId: currentUserId,
              type: 'SYSTEM' as const,
              projectId: oldEntity.projectId,
              targetId: id,
              message: `${authorName} 為《${project?.title || '未知專案'}》的設定「${targetName}」建立了新存檔：「${versionName}」`,
              link: `/novel_list/${oldEntity.projectId}/settings`,
            })),
          });
        } catch {
          console.warn("設定已儲存，但協作通知傳送失敗");
        }
      });
    }

    return NextResponse.json(updatedEntity, { status: 200 });

  } catch (error) {
    console.error(`🔴 PUT 核心崩潰錯誤:`, error);
    return NextResponse.json({ error: '無法更新設定，後端核心異常' }, { status: 500 });
  }
}

// ==========================================
// 🗑️ DELETE 請求：刪除整筆設定項目
// ==========================================
export async function DELETE(request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;

    const targetEntity = await prisma.settingEntity.findUnique({
      where: { id },
      select: { projectId: true }
    });

    if (!targetEntity) {
      return NextResponse.json({ error: '找不到該設定項目' }, { status: 404 });
    }

    const auth = await verifyProjectAccess(targetEntity.projectId, [
      PROJECT_ROLES.OWNER,
      PROJECT_ROLES.EDITOR
    ]);

    if (!auth.isAuthorized) return NextResponse.json({ error: auth.error }, { status: auth.status });
    
    await prisma.settingEntity.update({
      where: { id },
      data: {
        deletedAt: new Date(),
        chapters: { set: [] }
      }
    });
    return NextResponse.json({ message: '刪除成功，章節關聯已連鎖抹除' }, { status: 200 });
  } catch (error) {
    console.error(`DELETE 錯誤:`, error);
    return NextResponse.json({ error: '無法刪除設定' }, { status: 500 });
  }
}