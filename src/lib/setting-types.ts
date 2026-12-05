export type SettingFormType = 'character' | 'faction' | 'item' | 'event' | 'location' | 'custom';

export interface SettingItemLike {
  id: string;
  name?: string;
  title?: string;
  category?: string;
  type?: string;
  formType?: string;
  content?: {
    formType?: string;
    category?: string;
    [key: string]: unknown;
  } | unknown;
}

interface SettingGroupLike<T extends SettingItemLike> {
  category?: string;
  categoryName?: string;
  items?: T[];
}

export function getSettingDisplayName(
  item: SettingItemLike,
  fallback = '未命名設定'
): string {
  return item.name || item.title || fallback;
}

export function resolveSettingFormType(
  item: SettingItemLike | null | undefined,
  groupCategory?: string
): SettingFormType {
  if (!item) return 'custom';
  const contentObj =
    item.content && typeof item.content === 'object'
      ? (item.content as { formType?: string; category?: string })
      : null;

  // 1. 優先以明確標註的 formType 判斷
  const explicitFormType = (item.formType || contentObj?.formType || '').toLowerCase();
  if (['character', 'faction', 'item', 'event', 'location'].includes(explicitFormType)) {
    return explicitFormType as SettingFormType;
  }

  // 2. 次優先：標準英文 type / category / ID 前綴
  const rawType = (item.type || '').toLowerCase();
  if (['character', 'faction', 'item', 'event', 'location'].includes(rawType)) {
    return rawType as SettingFormType;
  }

  const rawCat = (item.category || contentObj?.category || '').toLowerCase();
  if (['character', 'faction', 'item', 'event', 'location'].includes(rawCat)) {
    return rawCat as SettingFormType;
  }

  if (item.id?.startsWith('char-')) return 'character';
  if (item.id?.startsWith('faction-')) return 'faction';

  // 3. 若明確指定為 custom，尊重使用者切回通用表單
  if (explicitFormType === 'custom') {
    return 'custom';
  }

  // 4. 最後依項目分類名稱或所屬目錄名稱推斷
  const combinedCategory = `${rawCat} ${(groupCategory || '').toLowerCase()}`;
  if (combinedCategory.includes('人物') || combinedCategory.includes('角色') || combinedCategory.includes('character')) {
    return 'character';
  }
  if (combinedCategory.includes('組織') || combinedCategory.includes('陣營') || combinedCategory.includes('勢力') || combinedCategory.includes('faction')) {
    return 'faction';
  }
  if (combinedCategory.includes('物品') || combinedCategory.includes('道具') || combinedCategory.includes('裝備') || combinedCategory.includes('item')) {
    return 'item';
  }
  if (combinedCategory.includes('事件') || combinedCategory.includes('歷史') || combinedCategory.includes('event')) {
    return 'event';
  }
  if (combinedCategory.includes('地點') || combinedCategory.includes('場景') || combinedCategory.includes('世界') || combinedCategory.includes('location')) {
    return 'location';
  }

  return 'custom';
}

export function collectSettingsByFormType<T extends SettingItemLike>(
  groups: SettingGroupLike<T>[] = [],
  targetType: SettingFormType
): T[] {
  const seen = new Set<string>();
  const result: T[] = [];

  for (const group of groups) {
    const groupCat = group.category || group.categoryName || '';
    for (const item of group.items || []) {
      if (!item?.id || seen.has(item.id)) continue;
      if (resolveSettingFormType(item, groupCat) === targetType) {
        seen.add(item.id);
        result.push(item);
      }
    }
  }

  return result;
}
