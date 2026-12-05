// src/lib/embedding.ts

function extractSemanticText(obj: any): string {
  if (!obj) return '';
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const pureNoiseRegex = /^[0-9:\-\s\.,\/\\]+$/;
  let textParts: string[] = [];

  function recurse(current: any) {
    if (typeof current === 'string') {
      const trimmed = current.trim();
      if (trimmed && trimmed.length > 1 && !uuidRegex.test(trimmed) && !pureNoiseRegex.test(trimmed)) {
        textParts.push(trimmed);
      }
    } else if (Array.isArray(current)) {
      current.forEach(item => recurse(item));
    } else if (typeof current === 'object' && current !== null) {
      for (const key in current) {
        if (['id', 'targetId', 'faction', 'projectId', 'categoryId', 'color', 'icon', 'date', 'time'].includes(key)) continue;
        recurse(current[key]);
      }
    }
  }

  recurse(obj);
  return textParts.join('，');
}

export function buildEmbeddingText(mainTitle: string, contentObj: any): string {
  const dynamicText = extractSemanticText(contentObj);
  if (!dynamicText && (!mainTitle || mainTitle.trim().length <= 1)) return '';
  return `項目：${mainTitle}。設定細節：${dynamicText || '暫無詳細描述'}`.trim();
}

// src/lib/embedding.ts 內部的 generateEmbedding 函式

export async function generateEmbedding(text: string): Promise<number[]> {
  if (!text || text.trim() === '') {
    console.warn("⚠️ [Embedding System] 偵測到空文字輸入，跳過向量化。");
    return [];
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn("尚未設定 GEMINI_API_KEY，略過向量化");
    return [];
  }

  const modelId = "gemini-embedding-001";
  const endpoints = [
    `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:embedContent`,
    `https://generativelanguage.googleapis.com/v1/models/${modelId}:embedContent`,
    `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:embedContent` // 備用第三軌
  ];

  for (let i = 0; i < endpoints.length; i++) {
    const apiUrl = endpoints[i];
    
    // 每次請求最多等待三秒。
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000); 

    try {
      const response = await fetch(apiUrl, {
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        method: "POST",
        body: JSON.stringify({ 
          content: {
            parts: [{ text: text }]
          }
        }),
        signal: controller.signal
      });

      if (!response.ok) {
        throw new Error(`Gemini API HTTP ${response.status}`);
      }

      const result = await response.json();

      let embeddingArray: any = result?.embedding?.values;

      // 2. 如果你的程式可能同時對接其他 API (例如會回傳巢狀陣列 [[...]] 的 OpenAI)
      // 下面這個 while 迴圈才能發揮「攤平陣列」的作用
      while (Array.isArray(embeddingArray) && embeddingArray.length > 0 && Array.isArray(embeddingArray[0])) {
        embeddingArray = embeddingArray[0];
      }

      // 3. 最後驗證拿到的到底是不是純數字陣列
      if (!Array.isArray(embeddingArray)) {
        throw new Error("Gemini API 沒有回傳向量");
      }
      let googleVector = embeddingArray as number[];
      if (googleVector.length > 768 && googleVector.length % 768 === 0) {
          const chunkSize = 768;
          const numVectors = googleVector.length / chunkSize; // 計算有幾組向量 (例如 4 組)
          const averagedVector = new Array(chunkSize).fill(0);

          // 將所有組別的向量在相同維度上相加
          for (let d = 0; d < chunkSize; d++) {
            for (let v = 0; v < numVectors; v++) {
              averagedVector[d] += googleVector[v * chunkSize + d];
            }
            // 取平均值，融合所有段落的語意
            averagedVector[d] /= numVectors;
          }
          
          googleVector = averagedVector; // 成功融合，變回完美的 768 維資訊集合體！
        }
      // 💡 核心對接補零：Gemini 原生 768 維，我們在這邊幫它自動補零到你期待的 1024 維
      if (googleVector.length === 768) {
        const padding = new Array(1024 - 768).fill(0);
        googleVector = [...googleVector, ...padding];
      }

      const finalVector = googleVector;
  
      if (finalVector.length !== 1024) {
        throw new Error(`向量維度異常：預期 1024，實際產出 ${finalVector.length}`);
      }

      console.log(`🎯 [Embedding System] 向量化成功！使用節點 [${i + 1}]，維度：${finalVector.length}`);
      return finalVector;

    } catch {
      console.warn(`Gemini 向量化請求失敗（第 ${i + 1} 次）`);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  return [];
}
