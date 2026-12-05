export interface TiptapMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface TiptapNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: TiptapNode[];
  marks?: TiptapMark[];
  text?: string;
}

export interface TiptapDoc {
  type: 'doc';
  content: TiptapNode[];
}

export type MergeHunkKind = 'unchanged' | 'remote_change' | 'local_change' | 'conflict';

export type ChangeSubType = 'added' | 'modified' | 'deleted';

export type HunkResolution =
  | 'local'
  | 'remote'
  | 'both_local_first'
  | 'both_remote_first'
  | 'custom'
  | null;

export interface MergeHunk {
  id: string;
  kind: MergeHunkKind;
  subType?: ChangeSubType;
  baseBlocks: TiptapNode[];
  localBlocks: TiptapNode[];
  remoteBlocks: TiptapNode[];
}

export interface ChapterSnapshot {
  title: string;
  content: unknown;
  updatedAt?: string | null;
  authorName?: string | null;
}

export interface MergeSummary {
  totalHunks: number;
  conflictCount: number;
  unresolvedConflictCount: number;
  remoteChangeCount: number;
  localChangeCount: number;
  unchangedBlockCount: number;
}

interface ChangeRegion {
  bStart: number;
  bEnd: number;
  tStart: number;
  tEnd: number;
}

function cloneNode(node: TiptapNode): TiptapNode {
  return JSON.parse(JSON.stringify(node)) as TiptapNode;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

/**
 * 將純文字（多段以換行分隔）轉換為乾淨的 Tiptap paragraph 節點陣列。
 */
export function plainTextToTiptapBlocks(text: string): TiptapNode[] {
  const normalized = text.replace(/\r\n/g, '\n');
  if (normalized.trim() === '' && normalized.length === 0) {
    return [];
  }

  const lines = normalized.split('\n');
  return lines.map((line) => {
    if (line.length === 0) {
      return { type: 'paragraph' };
    }
    return {
      type: 'paragraph',
      content: [{ type: 'text', text: line }],
    };
  });
}

/**
 * 從 Tiptap JSON、HTML 字串或空值安全萃取出頂層段落區塊陣列。
 */
export function extractDocBlocks(doc: unknown): TiptapNode[] {
  if (!doc) return [];

  if (typeof doc === 'string') {
    const trimmed = doc.trim();
    if (!trimmed) return [];

    // 簡易 HTML 區塊拆解（處理像 '<p>開始撰寫...</p>' 的預設初值）
    if (/<[a-z][\s\S]*>/i.test(trimmed)) {
      const withBreaks = trimmed
        .replace(/<\/(p|div|h[1-6]|li|blockquote)>/gi, '\n')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '');
      const decoded = decodeHtmlEntities(withBreaks).replace(/\n+$/g, '');
      return plainTextToTiptapBlocks(decoded);
    }

    return plainTextToTiptapBlocks(trimmed);
  }

  if (typeof doc === 'object' && doc !== null) {
    const record = doc as Record<string, unknown>;
    if (record.type === 'doc' && Array.isArray(record.content)) {
      return (record.content as TiptapNode[]).map(cloneNode);
    }
    if (Array.isArray(record.content)) {
      return (record.content as TiptapNode[]).map(cloneNode);
    }
  }

  return [];
}

/**
 * 從單一 Tiptap 節點遞迴萃取可讀純文字（用於差異顯示、預覽與手動融合預設文字）。
 */
export function extractNodePlainText(node: TiptapNode): string {
  if (!node) return '';

  if (typeof node.text === 'string') {
    return node.text;
  }

  if (node.type === 'hardBreak') {
    return '\n';
  }

  if (node.type === 'inlineMath' || node.type === 'math' || node.type === 'blockMath') {
    const latex = typeof node.attrs?.latex === 'string' ? node.attrs.latex : '';
    return latex ? `$${latex}$` : '';
  }

  if (node.type === 'horizontalRule') {
    return '---';
  }

  if (!Array.isArray(node.content) || node.content.length === 0) {
    return '';
  }

  if (node.type === 'bulletList' || node.type === 'orderedList') {
    return node.content
      .map((item, idx) => {
        const prefix = node.type === 'orderedList' ? `${idx + 1}. ` : '• ';
        return `${prefix}${extractNodePlainText(item)}`;
      })
      .join('\n');
  }

  if (node.type === 'listItem' || node.type === 'blockquote') {
    return node.content.map(extractNodePlainText).join('\n');
  }

  return node.content.map(extractNodePlainText).join('');
}

export function extractBlocksPlainText(blocks: TiptapNode[]): string {
  return blocks.map(extractNodePlainText).join('\n');
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const item = record[key];
      if (item === undefined || item === null) continue;
      if (key === 'marks' && Array.isArray(item) && item.length === 0) continue;
      if (key === 'content' && Array.isArray(item) && item.length === 0) continue;
      if (key === 'attrs' && typeof item === 'object' && !Array.isArray(item)) {
        const normalizedAttrs = canonicalizeValue(item) as Record<string, unknown>;
        if (Object.keys(normalizedAttrs).length === 0) continue;
        sorted[key] = normalizedAttrs;
        continue;
      }
      sorted[key] = canonicalizeValue(item);
    }
    return sorted;
  }
  return value;
}

/**
 * 產生穩定的區塊指紋（包含文字與粗體／斜體等格式標記，忽略空屬性與預設空陣列差異）。
 */
export function serializeBlockKey(node: TiptapNode): string {
  // 將只含空字串 text 節點的 paragraph 視為標準空白 paragraph
  if (
    node.type === 'paragraph' &&
    Array.isArray(node.content) &&
    node.content.length === 1 &&
    node.content[0].type === 'text' &&
    node.content[0].text === ''
  ) {
    return JSON.stringify(canonicalizeValue({ ...node, content: undefined }));
  }
  return JSON.stringify(canonicalizeValue(node));
}

function areBlockArraysEqual(a: TiptapNode[], b: TiptapNode[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (serializeBlockKey(a[i]) !== serializeBlockKey(b[i])) {
      return false;
    }
  }
  return true;
}

/**
 * 計算兩組區塊鍵值的最長共同子序列配對（先切除共同前綴與後綴以確保長章節效能）。
 */
function computeLcsMatches(aKeys: string[], bKeys: string[]): Array<[number, number]> {
  const aLen = aKeys.length;
  const bLen = bKeys.length;

  let prefix = 0;
  while (prefix < aLen && prefix < bLen && aKeys[prefix] === bKeys[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < aLen - prefix &&
    suffix < bLen - prefix &&
    aKeys[aLen - 1 - suffix] === bKeys[bLen - 1 - suffix]
  ) {
    suffix += 1;
  }

  const matches: Array<[number, number]> = [];
  for (let i = 0; i < prefix; i += 1) {
    matches.push([i, i]);
  }

  const midA = aLen - prefix - suffix;
  const midB = bLen - prefix - suffix;

  if (midA > 0 && midB > 0) {
    // 防止極端超長章節（例如單章超過 2000 段且全數重寫）耗盡記憶體
    if (midA * midB <= 4_000_000) {
      const cols = midB + 1;
      const dp = new Int32Array((midA + 1) * cols);

      for (let i = midA - 1; i >= 0; i -= 1) {
        const aKey = aKeys[prefix + i];
        const rowOffset = i * cols;
        const nextRowOffset = (i + 1) * cols;
        for (let j = midB - 1; j >= 0; j -= 1) {
          if (aKey === bKeys[prefix + j]) {
            dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
          } else {
            const down = dp[nextRowOffset + j];
            const right = dp[rowOffset + j + 1];
            dp[rowOffset + j] = down >= right ? down : right;
          }
        }
      }

      let i = 0;
      let j = 0;
      while (i < midA && j < midB) {
        if (aKeys[prefix + i] === bKeys[prefix + j]) {
          matches.push([prefix + i, prefix + j]);
          i += 1;
          j += 1;
        } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
          i += 1;
        } else {
          j += 1;
        }
      }
    }
  }

  for (let s = suffix - 1; s >= 0; s -= 1) {
    matches.push([aLen - 1 - s, bLen - 1 - s]);
  }

  return matches;
}

function buildChangeRegions(baseKeys: string[], targetKeys: string[]): ChangeRegion[] {
  const matches = computeLcsMatches(baseKeys, targetKeys);
  const regions: ChangeRegion[] = [];

  let prevB = -1;
  let prevT = -1;

  const sentinels: Array<[number, number]> = [...matches, [baseKeys.length, targetKeys.length]];

  for (const [nextB, nextT] of sentinels) {
    const bStart = prevB + 1;
    const bEnd = nextB;
    const tStart = prevT + 1;
    const tEnd = nextT;

    if (bEnd > bStart || tEnd > tStart) {
      regions.push({ bStart, bEnd, tStart, tEnd });
    }

    prevB = nextB;
    prevT = nextT;
  }

  return regions;
}

function classifySingleSideSubType(baseCount: number, sideCount: number): ChangeSubType {
  if (baseCount === 0 && sideCount > 0) return 'added';
  if (baseCount > 0 && sideCount === 0) return 'deleted';
  return 'modified';
}

function regionsOverlap(a: ChangeRegion, b: ChangeRegion): boolean {
  const aIsInsert = a.bStart === a.bEnd;
  const bIsInsert = b.bStart === b.bEnd;

  if (aIsInsert && bIsInsert) {
    return a.bStart === b.bStart;
  }
  if (aIsInsert) {
    return b.bStart < a.bStart && a.bStart < b.bEnd;
  }
  if (bIsInsert) {
    return a.bStart < b.bStart && b.bStart < a.bEnd;
  }
  return Math.max(a.bStart, b.bStart) < Math.min(a.bEnd, b.bEnd);
}

function buildTwoWayMergeHunks(localBlocks: TiptapNode[], remoteBlocks: TiptapNode[]): MergeHunk[] {
  const localKeys = localBlocks.map(serializeBlockKey);
  const remoteKeys = remoteBlocks.map(serializeBlockKey);
  const matches = computeLcsMatches(localKeys, remoteKeys);

  const hunks: MergeHunk[] = [];
  let hunkSeq = 0;
  let prevL = -1;
  let prevR = -1;
  const sentinels: Array<[number, number]> = [...matches, [localBlocks.length, remoteBlocks.length]];

  const pushUnchanged = (block: TiptapNode) => {
    const last = hunks[hunks.length - 1];
    if (last && last.kind === 'unchanged') {
      last.baseBlocks.push(cloneNode(block));
      last.localBlocks.push(cloneNode(block));
      last.remoteBlocks.push(cloneNode(block));
      return;
    }
    hunkSeq += 1;
    hunks.push({
      id: `hunk-${hunkSeq}`,
      kind: 'unchanged',
      baseBlocks: [cloneNode(block)],
      localBlocks: [cloneNode(block)],
      remoteBlocks: [cloneNode(block)],
    });
  };

  for (const [nextL, nextR] of sentinels) {
    const localSlice = localBlocks.slice(prevL + 1, nextL).map(cloneNode);
    const remoteSlice = remoteBlocks.slice(prevR + 1, nextR).map(cloneNode);

    if (localSlice.length > 0 && remoteSlice.length > 0) {
      hunkSeq += 1;
      hunks.push({
        id: `hunk-${hunkSeq}`,
        kind: 'conflict',
        baseBlocks: [],
        localBlocks: localSlice,
        remoteBlocks: remoteSlice,
      });
    } else if (localSlice.length > 0) {
      hunkSeq += 1;
      hunks.push({
        id: `hunk-${hunkSeq}`,
        kind: 'local_change',
        subType: 'added',
        baseBlocks: [],
        localBlocks: localSlice,
        remoteBlocks: [],
      });
    } else if (remoteSlice.length > 0) {
      hunkSeq += 1;
      hunks.push({
        id: `hunk-${hunkSeq}`,
        kind: 'remote_change',
        subType: 'added',
        baseBlocks: [],
        localBlocks: [],
        remoteBlocks: remoteSlice,
      });
    }

    if (nextL < localBlocks.length) {
      pushUnchanged(localBlocks[nextL]);
    }

    prevL = nextL;
    prevR = nextR;
  }

  return hunks;
}

/**
 * 段落級三方比對引擎（base / local / remote）：
 * - 絕不靜默吞掉任何一方的新增、修改或刪除；
 * - 每個差異段落都會依故事先後順序與上下文完整呈現，供創作者檢視與選擇。
 */
export function buildThreeWayMergeHunks(
  baseDoc: unknown,
  localDoc: unknown,
  remoteDoc: unknown
): MergeHunk[] {
  const baseBlocks = extractDocBlocks(baseDoc);
  const localBlocks = extractDocBlocks(localDoc);
  const remoteBlocks = extractDocBlocks(remoteDoc);

  if (baseBlocks.length === 0) {
    return buildTwoWayMergeHunks(localBlocks, remoteBlocks);
  }

  const baseKeys = baseBlocks.map(serializeBlockKey);
  const localKeys = localBlocks.map(serializeBlockKey);
  const remoteKeys = remoteBlocks.map(serializeBlockKey);

  const localRegions = buildChangeRegions(baseKeys, localKeys);
  const remoteRegions = buildChangeRegions(baseKeys, remoteKeys);

  const hunks: MergeHunk[] = [];
  let hunkSeq = 0;

  const pushUnchangedRange = (start: number, end: number) => {
    if (end <= start) return;
    const slice = baseBlocks.slice(start, end).map(cloneNode);
    const last = hunks[hunks.length - 1];
    if (last && last.kind === 'unchanged') {
      last.baseBlocks.push(...slice);
      last.localBlocks.push(...slice.map(cloneNode));
      last.remoteBlocks.push(...slice.map(cloneNode));
      return;
    }
    hunkSeq += 1;
    hunks.push({
      id: `hunk-${hunkSeq}`,
      kind: 'unchanged',
      baseBlocks: slice,
      localBlocks: slice.map(cloneNode),
      remoteBlocks: slice.map(cloneNode),
    });
  };

  let li = 0;
  let ri = 0;
  let bPos = 0;
  let lPos = 0;
  let rPos = 0;
  const totalBase = baseBlocks.length;

  while (bPos < totalBase || li < localRegions.length || ri < remoteRegions.length) {
    const nextL = li < localRegions.length ? localRegions[li] : null;
    const nextR = ri < remoteRegions.length ? remoteRegions[ri] : null;

    const nextChangeBase = Math.min(
      nextL ? nextL.bStart : totalBase + 1,
      nextR ? nextR.bStart : totalBase + 1
    );

    if (bPos < nextChangeBase && bPos < totalBase) {
      const unchangedEnd = Math.min(totalBase, nextChangeBase);
      const count = unchangedEnd - bPos;
      pushUnchangedRange(bPos, unchangedEnd);
      bPos += count;
      lPos += count;
      rPos += count;
      continue;
    }

    if (!nextL && !nextR) {
      break;
    }

    const lReady = nextL !== null && nextL.bStart === bPos;
    const rReady = nextR !== null && nextR.bStart === bPos;

    // 判斷兩邊即將發生的變動是否需要合併為同一個衝突群組
    let isClusterConflict = false;
    if (lReady && rReady && nextL && nextR) {
      isClusterConflict = regionsOverlap(nextL, nextR);
    } else if (lReady && nextL && nextR) {
      isClusterConflict = regionsOverlap(nextL, nextR);
    } else if (rReady && nextR && nextL) {
      isClusterConflict = regionsOverlap(nextR, nextL);
    }

    if (!isClusterConflict) {
      // 若一邊是位於 bPos 的純插入，另一邊是從 bPos 開始的修改/刪除，先處理純插入以維持基準同步
      const preferLocal =
        lReady &&
        (!rReady ||
          (nextL !== null && nextL.bStart === nextL.bEnd && nextR !== null && nextR.bStart < nextR.bEnd));

      if (preferLocal && nextL) {
        const baseSlice = baseBlocks.slice(nextL.bStart, nextL.bEnd).map(cloneNode);
        const localSlice = localBlocks.slice(nextL.tStart, nextL.tEnd).map(cloneNode);
        const remoteSlice = remoteBlocks.slice(rPos, rPos + baseSlice.length).map(cloneNode);

        hunkSeq += 1;
        hunks.push({
          id: `hunk-${hunkSeq}`,
          kind: 'local_change',
          subType: classifySingleSideSubType(baseSlice.length, localSlice.length),
          baseBlocks: baseSlice,
          localBlocks: localSlice,
          remoteBlocks: remoteSlice,
        });

        li += 1;
        bPos = nextL.bEnd;
        lPos = nextL.tEnd;
        rPos += baseSlice.length;
        continue;
      }

      if (rReady && nextR) {
        const baseSlice = baseBlocks.slice(nextR.bStart, nextR.bEnd).map(cloneNode);
        const localSlice = localBlocks.slice(lPos, lPos + baseSlice.length).map(cloneNode);
        const remoteSlice = remoteBlocks.slice(nextR.tStart, nextR.tEnd).map(cloneNode);

        hunkSeq += 1;
        hunks.push({
          id: `hunk-${hunkSeq}`,
          kind: 'remote_change',
          subType: classifySingleSideSubType(baseSlice.length, remoteSlice.length),
          baseBlocks: baseSlice,
          localBlocks: localSlice,
          remoteBlocks: remoteSlice,
        });

        ri += 1;
        bPos = nextR.bEnd;
        rPos = nextR.tEnd;
        lPos += baseSlice.length;
        continue;
      }
    }

    // 重疊變動群組：向外擴張直到沒有任何相交的本地或遠端變動區段
    const spanStart = bPos;
    let spanEnd = bPos;
    const lClusterStart = lPos;
    const rClusterStart = rPos;
    let lastLBEnd = bPos;
    let lastLPos = lPos;
    let lastRBEnd = bPos;
    let lastRPos = rPos;

    // 種子放入起始區段
    if (lReady && nextL) {
      spanEnd = Math.max(spanEnd, nextL.bEnd);
      lastLBEnd = nextL.bEnd;
      lastLPos = nextL.tEnd;
      li += 1;
    }
    if (rReady && nextR && (spanEnd === spanStart || regionsOverlap({ bStart: spanStart, bEnd: spanEnd, tStart: 0, tEnd: 0 }, nextR))) {
      spanEnd = Math.max(spanEnd, nextR.bEnd);
      lastRBEnd = nextR.bEnd;
      lastRPos = nextR.tEnd;
      ri += 1;
    }

    let expanded = true;
    while (expanded) {
      expanded = false;
      const currentSpan: ChangeRegion = { bStart: spanStart, bEnd: spanEnd, tStart: 0, tEnd: 0 };

      if (li < localRegions.length && regionsOverlap(currentSpan, localRegions[li])) {
        const region = localRegions[li];
        spanEnd = Math.max(spanEnd, region.bEnd);
        lastLBEnd = region.bEnd;
        lastLPos = region.tEnd;
        li += 1;
        expanded = true;
      }

      const updatedSpan: ChangeRegion = { bStart: spanStart, bEnd: spanEnd, tStart: 0, tEnd: 0 };
      if (ri < remoteRegions.length && regionsOverlap(updatedSpan, remoteRegions[ri])) {
        const region = remoteRegions[ri];
        spanEnd = Math.max(spanEnd, region.bEnd);
        lastRBEnd = region.bEnd;
        lastRPos = region.tEnd;
        ri += 1;
        expanded = true;
      }
    }

    const lClusterEnd = lastLPos + (spanEnd - lastLBEnd);
    const rClusterEnd = lastRPos + (spanEnd - lastRBEnd);

    const baseSlice = baseBlocks.slice(spanStart, spanEnd).map(cloneNode);
    const localSlice = localBlocks.slice(lClusterStart, lClusterEnd).map(cloneNode);
    const remoteSlice = remoteBlocks.slice(rClusterStart, rClusterEnd).map(cloneNode);

    // 若雙方剛好做了完全相同的修改或刪除，視為無衝突（直接呈現為未變更段落）
    if (areBlockArraysEqual(localSlice, remoteSlice)) {
      if (localSlice.length > 0) {
        const last = hunks[hunks.length - 1];
        if (last && last.kind === 'unchanged') {
          last.baseBlocks.push(...localSlice.map(cloneNode));
          last.localBlocks.push(...localSlice.map(cloneNode));
          last.remoteBlocks.push(...localSlice.map(cloneNode));
        } else {
          hunkSeq += 1;
          hunks.push({
            id: `hunk-${hunkSeq}`,
            kind: 'unchanged',
            baseBlocks: localSlice.map(cloneNode),
            localBlocks: localSlice.map(cloneNode),
            remoteBlocks: localSlice.map(cloneNode),
          });
        }
      }
    } else {
      // 在衝突群組內部先剝離雙方完全相同的段落，避免原有未變動段落被誤包入衝突區塊而重複
      const localSliceKeys = localSlice.map(serializeBlockKey);
      const remoteSliceKeys = remoteSlice.map(serializeBlockKey);
      const innerMatches = computeLcsMatches(localSliceKeys, remoteSliceKeys);

      if (innerMatches.length === 0) {
        hunkSeq += 1;
        hunks.push({
          id: `hunk-${hunkSeq}`,
          kind: 'conflict',
          baseBlocks: baseSlice,
          localBlocks: localSlice,
          remoteBlocks: remoteSlice,
        });
      } else {
        const innerSentinels: Array<[number, number]> = [
          ...innerMatches,
          [localSlice.length, remoteSlice.length],
        ];
        let prevInnerL = -1;
        let prevInnerR = -1;
        let baseUsed = false;

        for (const [nextInnerL, nextInnerR] of innerSentinels) {
          const subLocal = localSlice.slice(prevInnerL + 1, nextInnerL).map(cloneNode);
          const subRemote = remoteSlice.slice(prevInnerR + 1, nextInnerR).map(cloneNode);

          if (subLocal.length > 0 && subRemote.length > 0) {
            hunkSeq += 1;
            hunks.push({
              id: `hunk-${hunkSeq}`,
              kind: 'conflict',
              baseBlocks: !baseUsed ? baseSlice.map(cloneNode) : [],
              localBlocks: subLocal,
              remoteBlocks: subRemote,
            });
            baseUsed = true;
          } else if (subLocal.length > 0) {
            hunkSeq += 1;
            hunks.push({
              id: `hunk-${hunkSeq}`,
              kind: 'local_change',
              subType: 'added',
              baseBlocks: [],
              localBlocks: subLocal,
              remoteBlocks: [],
            });
          } else if (subRemote.length > 0) {
            hunkSeq += 1;
            hunks.push({
              id: `hunk-${hunkSeq}`,
              kind: 'remote_change',
              subType: 'added',
              baseBlocks: [],
              localBlocks: [],
              remoteBlocks: subRemote,
            });
          }

          if (nextInnerL < localSlice.length) {
            const matchedBlock = cloneNode(localSlice[nextInnerL]);
            const last = hunks[hunks.length - 1];
            if (last && last.kind === 'unchanged') {
              last.baseBlocks.push(cloneNode(matchedBlock));
              last.localBlocks.push(cloneNode(matchedBlock));
              last.remoteBlocks.push(cloneNode(matchedBlock));
            } else {
              hunkSeq += 1;
              hunks.push({
                id: `hunk-${hunkSeq}`,
                kind: 'unchanged',
                baseBlocks: [cloneNode(matchedBlock)],
                localBlocks: [cloneNode(matchedBlock)],
                remoteBlocks: [cloneNode(matchedBlock)],
              });
            }
          }

          prevInnerL = nextInnerL;
          prevInnerR = nextInnerR;
        }
      }
    }

    bPos = spanEnd;
    lPos = lClusterEnd;
    rPos = rClusterEnd;
  }

  return hunks;
}

/**
 * 預設決策表：
 * - `conflict` 預設為 `null`（必須由創作者明確選擇，避免誤覆蓋）
 * - `remote_change` 預設為 `'remote'`（納入對方變動，但仍清楚顯示並可隨時切換忽略或微調）
 * - `local_change` 預設為 `'local'`（保留自己的變動，並可隨時切換捨棄或微調）
 * - `unchanged` 預設為 `'local'`
 */
export function getDefaultResolutions(hunks: MergeHunk[]): Record<string, HunkResolution> {
  const map: Record<string, HunkResolution> = {};
  for (const hunk of hunks) {
    if (hunk.kind === 'conflict') {
      map[hunk.id] = null;
    } else if (hunk.kind === 'remote_change') {
      map[hunk.id] = 'remote';
    } else {
      map[hunk.id] = 'local';
    }
  }
  return map;
}

function tokenizeForInlineMerge(text: string): string[] {
  const chars = Array.from(text);
  if (chars.length <= 800) {
    return chars;
  }
  // 超長段落改以標點／空白／換行切分，兼顧準確度與效能
  const parts = text.match(/(\n|[^\s\n，。！？；：、,.!?;:]+|[，。！？；：、,.!?;:\s]+)/g);
  return parts ?? chars;
}

function mergeTwoSegmentsWithoutDuplicatePrefix(
  first: string[],
  second: string[]
): string[] {
  let prefixLen = 0;
  while (
    prefixLen < first.length &&
    prefixLen < second.length &&
    first[prefixLen] === second[prefixLen] &&
    first[prefixLen] !== '\n'
  ) {
    prefixLen += 1;
  }

  // 若共同前綴少於 4 個字，視為兩段獨立新文，不做前綴合併
  if (prefixLen < 4) {
    return [...first, ...second];
  }

  const prefix = first.slice(0, prefixLen);
  const firstRest = first.slice(prefixLen);
  const secondRest = second.slice(prefixLen);
  const separator = prefix[prefix.length - 1] === ' ' ? [' '] : [];

  return [...prefix, ...firstRest, ...separator, ...secondRest];
}

/**
 * 段落內三方文字智慧合併：
 * 以 base 為共同基準，保留原有文字一次並疊合雙方各自的新增／修改／刪除，
 * 避免選擇「保留雙方修改」時把原本就有的文字重複複製兩次。
 */
export function smartMergeThreeWayText(
  baseText: string,
  localText: string,
  remoteText: string,
  order: 'local_first' | 'remote_first'
): string {
  if (localText === remoteText) return localText;
  if (localText === baseText) return remoteText;
  if (remoteText === baseText) return localText;

  const baseTokens = tokenizeForInlineMerge(baseText);
  const localTokens = tokenizeForInlineMerge(localText);
  const remoteTokens = tokenizeForInlineMerge(remoteText);

  if (baseTokens.length === 0) {
    const first = order === 'local_first' ? localTokens : remoteTokens;
    const second = order === 'local_first' ? remoteTokens : localTokens;
    return mergeTwoSegmentsWithoutDuplicatePrefix(first, second).join('');
  }

  const localRegions = buildChangeRegions(baseTokens, localTokens);
  const remoteRegions = buildChangeRegions(baseTokens, remoteTokens);

  const result: string[] = [];
  let li = 0;
  let ri = 0;
  let bPos = 0;
  let lPos = 0;
  let rPos = 0;
  const totalBase = baseTokens.length;

  while (bPos < totalBase || li < localRegions.length || ri < remoteRegions.length) {
    const nextL = li < localRegions.length ? localRegions[li] : null;
    const nextR = ri < remoteRegions.length ? remoteRegions[ri] : null;

    const nextChangeBase = Math.min(
      nextL ? nextL.bStart : totalBase + 1,
      nextR ? nextR.bStart : totalBase + 1
    );

    if (bPos < nextChangeBase && bPos < totalBase) {
      const unchangedEnd = Math.min(totalBase, nextChangeBase);
      const count = unchangedEnd - bPos;
      result.push(...baseTokens.slice(bPos, unchangedEnd));
      bPos += count;
      lPos += count;
      rPos += count;
      continue;
    }

    if (!nextL && !nextR) break;

    const lReady = nextL !== null && nextL.bStart === bPos;
    const rReady = nextR !== null && nextR.bStart === bPos;

    let isClusterConflict = false;
    if (lReady && rReady && nextL && nextR) {
      isClusterConflict = regionsOverlap(nextL, nextR);
    } else if (lReady && nextL && nextR) {
      isClusterConflict = regionsOverlap(nextL, nextR);
    } else if (rReady && nextR && nextL) {
      isClusterConflict = regionsOverlap(nextR, nextL);
    }

    if (!isClusterConflict) {
      const preferLocal =
        lReady &&
        (!rReady ||
          (nextL !== null && nextL.bStart === nextL.bEnd && nextR !== null && nextR.bStart < nextR.bEnd));

      if (preferLocal && nextL) {
        result.push(...localTokens.slice(nextL.tStart, nextL.tEnd));
        const baseSpan = nextL.bEnd - nextL.bStart;
        li += 1;
        bPos = nextL.bEnd;
        lPos = nextL.tEnd;
        rPos += baseSpan;
        continue;
      }

      if (rReady && nextR) {
        result.push(...remoteTokens.slice(nextR.tStart, nextR.tEnd));
        const baseSpan = nextR.bEnd - nextR.bStart;
        ri += 1;
        bPos = nextR.bEnd;
        rPos = nextR.tEnd;
        lPos += baseSpan;
        continue;
      }
    }

    const spanStart = bPos;
    let spanEnd = bPos;
    const lClusterStart = lPos;
    const rClusterStart = rPos;
    let lastLBEnd = bPos;
    let lastLPos = lPos;
    let lastRBEnd = bPos;
    let lastRPos = rPos;

    if (lReady && nextL) {
      spanEnd = Math.max(spanEnd, nextL.bEnd);
      lastLBEnd = nextL.bEnd;
      lastLPos = nextL.tEnd;
      li += 1;
    }
    if (
      rReady &&
      nextR &&
      (spanEnd === spanStart ||
        regionsOverlap({ bStart: spanStart, bEnd: spanEnd, tStart: 0, tEnd: 0 }, nextR))
    ) {
      spanEnd = Math.max(spanEnd, nextR.bEnd);
      lastRBEnd = nextR.bEnd;
      lastRPos = nextR.tEnd;
      ri += 1;
    }

    let expanded = true;
    while (expanded) {
      expanded = false;
      const currentSpan: ChangeRegion = { bStart: spanStart, bEnd: spanEnd, tStart: 0, tEnd: 0 };

      if (li < localRegions.length && regionsOverlap(currentSpan, localRegions[li])) {
        const region = localRegions[li];
        spanEnd = Math.max(spanEnd, region.bEnd);
        lastLBEnd = region.bEnd;
        lastLPos = region.tEnd;
        li += 1;
        expanded = true;
      }

      const updatedSpan: ChangeRegion = { bStart: spanStart, bEnd: spanEnd, tStart: 0, tEnd: 0 };
      if (ri < remoteRegions.length && regionsOverlap(updatedSpan, remoteRegions[ri])) {
        const region = remoteRegions[ri];
        spanEnd = Math.max(spanEnd, region.bEnd);
        lastRBEnd = region.bEnd;
        lastRPos = region.tEnd;
        ri += 1;
        expanded = true;
      }
    }

    const lClusterEnd = lastLPos + (spanEnd - lastLBEnd);
    const rClusterEnd = lastRPos + (spanEnd - lastRBEnd);

    const lSeg = localTokens.slice(lClusterStart, lClusterEnd);
    const rSeg = remoteTokens.slice(rClusterStart, rClusterEnd);

    if (lSeg.length === rSeg.length && lSeg.every((tok, idx) => tok === rSeg[idx])) {
      result.push(...lSeg);
    } else {
      const first = order === 'local_first' ? lSeg : rSeg;
      const second = order === 'local_first' ? rSeg : lSeg;
      result.push(...first, ...second);
    }

    bPos = spanEnd;
    lPos = lClusterEnd;
    rPos = rClusterEnd;
  }

  return result.join('');
}

/**
 * 判斷衝突區塊是否為「針對既有段落的共同修改」（雙方確實保留相當比例的原句，適合段內智慧合併而不重複原本文字）。
 * 若雙方只是把舊段徹底重寫成兩段截然不同的新段落，則維持兩段各自保留。
 */
export function hasSharedBaseForInlineMerge(hunk: MergeHunk): boolean {
  if (hunk.kind !== 'conflict') return false;
  if (hunk.localBlocks.length === 0 || hunk.remoteBlocks.length === 0) return false;

  const baseText = extractBlocksPlainText(hunk.baseBlocks).trim();
  const localText = extractBlocksPlainText(hunk.localBlocks);
  const remoteText = extractBlocksPlainText(hunk.remoteBlocks);

  if (baseText.length > 0) {
    const baseTokens = tokenizeForInlineMerge(baseText);
    const localTokens = tokenizeForInlineMerge(localText);
    const remoteTokens = tokenizeForInlineMerge(remoteText);

    const localMatchCount = computeLcsMatches(baseTokens, localTokens).length;
    const remoteMatchCount = computeLcsMatches(baseTokens, remoteTokens).length;
    const minMatch = Math.min(localMatchCount, remoteMatchCount);
    const minRequiredTokens = Math.min(2, baseTokens.length);

    return minMatch >= minRequiredTokens && minMatch / baseTokens.length >= 0.4;
  }

  // 若無 base（例如全新空白章節同時開始寫）但雙方為單段且開頭共用相同文字（>= 4 字），也走智慧合併避免重複
  if (hunk.localBlocks.length === 1 && hunk.remoteBlocks.length === 1) {
    const localChars = Array.from(localText);
    const remoteChars = Array.from(remoteText);
    let commonPrefix = 0;
    while (
      commonPrefix < localChars.length &&
      commonPrefix < remoteChars.length &&
      localChars[commonPrefix] === remoteChars[commonPrefix]
    ) {
      commonPrefix += 1;
    }
    return commonPrefix >= 4;
  }

  return false;
}

/**
 * 依指定決策解析單一區塊最終輸出的 Tiptap 段落節點陣列（供預覽與正式存檔共用，確保 100% 一致）。
 */
export function resolveHunkBlocks(
  hunk: MergeHunk,
  choice: HunkResolution,
  customTexts: Record<string, string> = {}
): TiptapNode[] {
  if (hunk.kind === 'unchanged') {
    return hunk.localBlocks.map(cloneNode);
  }

  switch (choice) {
    case 'local':
      return hunk.localBlocks.map(cloneNode);
    case 'remote':
      return hunk.remoteBlocks.map(cloneNode);
    case 'both_local_first':
    case 'both_remote_first': {
      const order = choice === 'both_local_first' ? 'local_first' : 'remote_first';
      if (hasSharedBaseForInlineMerge(hunk)) {
        const mergedText = smartMergeThreeWayText(
          extractBlocksPlainText(hunk.baseBlocks),
          extractBlocksPlainText(hunk.localBlocks),
          extractBlocksPlainText(hunk.remoteBlocks),
          order
        );
        return plainTextToTiptapBlocks(mergedText);
      }
      return order === 'local_first'
        ? [...hunk.localBlocks.map(cloneNode), ...hunk.remoteBlocks.map(cloneNode)]
        : [...hunk.remoteBlocks.map(cloneNode), ...hunk.localBlocks.map(cloneNode)];
    }
    case 'custom': {
      const raw = customTexts[hunk.id] ?? '';
      return plainTextToTiptapBlocks(raw);
    }
    default:
      // 尚未決策的衝突區塊（僅在預覽模式下出現）：暫顯示我的版本供參考
      return hunk.localBlocks.map(cloneNode);
  }
}

/**
 * 根據各區塊決策與手動改寫文字，組裝最終的 Tiptap JSON 文件。
 */
export function buildMergedDocument(
  hunks: MergeHunk[],
  resolutions: Record<string, HunkResolution>,
  customTexts: Record<string, string> = {}
): TiptapDoc {
  const mergedBlocks: TiptapNode[] = [];

  for (const hunk of hunks) {
    const choice = resolutions[hunk.id];
    mergedBlocks.push(...resolveHunkBlocks(hunk, choice, customTexts));
  }

  if (mergedBlocks.length === 0) {
    return {
      type: 'doc',
      content: [{ type: 'paragraph' }],
    };
  }

  return {
    type: 'doc',
    content: mergedBlocks,
  };
}

export function getMergeSummary(
  hunks: MergeHunk[],
  resolutions: Record<string, HunkResolution>
): MergeSummary {
  let conflictCount = 0;
  let unresolvedConflictCount = 0;
  let remoteChangeCount = 0;
  let localChangeCount = 0;
  let unchangedBlockCount = 0;

  for (const hunk of hunks) {
    if (hunk.kind === 'conflict') {
      conflictCount += 1;
      if (!resolutions[hunk.id]) {
        unresolvedConflictCount += 1;
      }
    } else if (hunk.kind === 'remote_change') {
      remoteChangeCount += 1;
    } else if (hunk.kind === 'local_change') {
      localChangeCount += 1;
    } else {
      unchangedBlockCount += hunk.localBlocks.length;
    }
  }

  return {
    totalHunks: hunks.length,
    conflictCount,
    unresolvedConflictCount,
    remoteChangeCount,
    localChangeCount,
    unchangedBlockCount,
  };
}

/**
 * 產生手動融合編輯器的預設起始文字（修改同一段落時直接預填智慧去重合併後的文字，不重複貼上原本就有的文字）。
 */
export function getInitialCustomText(hunk: MergeHunk): string {
  const localText = extractBlocksPlainText(hunk.localBlocks);
  const remoteText = extractBlocksPlainText(hunk.remoteBlocks);

  if (hunk.kind === 'conflict') {
    if (hasSharedBaseForInlineMerge(hunk)) {
      return smartMergeThreeWayText(
        extractBlocksPlainText(hunk.baseBlocks),
        localText,
        remoteText,
        'local_first'
      );
    }
    if (localText && remoteText) {
      return `${localText}\n\n${remoteText}`;
    }
    return localText || remoteText;
  }

  if (hunk.kind === 'remote_change') {
    return remoteText || extractBlocksPlainText(hunk.baseBlocks);
  }

  return localText || extractBlocksPlainText(hunk.baseBlocks);
}
