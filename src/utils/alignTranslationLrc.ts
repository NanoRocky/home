/**
 * 翻译歌词时间轴文本桥接对齐模块
 *
 * 原理：
 * 1. 网易云 / QQ 等平台的翻译歌词 (tlyric) 通常基于同源普通逐行 LRC 打轴，
 *    而逐字歌词 (YRC/QRC)、AMLL 或跨平台偷取歌词可能拥有独立的新时间轴。
 * 2. 本模块采用「翻译 --(精确时间戳 <= 50ms)--> 同源普通 LRC --(高置信度文本保序 DP)--> 当前生效正文」
 *    的三方文本桥接机制：
 *    - 每一行校准都有原文文本作证，天然免疫中英/英日稀疏翻译与密集元数据占位；
 *    - 若缺少同源桥接 LRC、桥接命中率不足或后置校验发现时间轴异常，直接熔断并原样返回原始翻译。
 */

import { removeLyricMetadata, isInstrumentalLyric } from "@/utils/removeLyricMetadata";
import { isInterludeMarkerText } from "@/utils/lyricInterlude";
import type {
  ExtractedMainLyricData,
  MainLyricAnchor,
  MainLyricSourcePayload,
  SongMeta,
  TranslationAlignResult,
  TranslationAlignStats,
  TranslationBlankPruneResult,
  TranslationLrcLine,
} from "@/typings/player";

// 若非空翻译行已有 >= 92% 落在正文锚点 ±25ms 内，视为已对齐并跳过
const ALREADY_ALIGNED_TOLERANCE_MS = 25;
const ALREADY_ALIGNED_RATIO = 0.92;

// 翻译行与同源桥接 LRC 之间的精确时间戳容差
const BRIDGE_TIME_TOLERANCE_MS = 50;
// 非空翻译行与桥接 LRC 的最低命中占比（低于此值说明翻译并非基于该 LRC 制作）
const MIN_BRIDGE_COVERAGE = 0.25;

// 允许的最大全局中位偏移（超过说明两份歌词疑似完全不是同一版本音轨）
const MAX_GLOBAL_OFFSET_MS = 10000;
// 文本保序 DP 允许的单行时间窗口（基于全局偏移修正后）
const MAX_DP_TIME_DIFF_MS = 4500;
// 原文文本最低相似度门槛（Dice 系数）
const MIN_TEXT_SIMILARITY = 0.72;
// 跨行合并对齐（1对多 / 多对1）的最小拼接文本长度（必须一字不差完全相等，杜绝错配）
const MIN_MERGE_TEXT_LEN = 4;
// 跨行合并允许的最大连续合并行数（如 1 句拆成 2~3 行，或 2~3 行合并为 1 句）
const MAX_MERGE_LINES = 3;
// 跨行合并内首尾分段允许的最大时间跨度（毫秒，防止跨越间奏误拼）
const MAX_MERGE_SPAN_MS = 12000;
// 多对一逐字拆分校准时，相邻子句起唱时间的最小合理间隔（毫秒，拦截伪逐字/塌缩字块）
const MIN_SPLIT_SUBLINE_GAP_MS = 100;
// 防止极端超大歌词文件导致内存暴涨
const MAX_DP_CELLS = 500000;
// 后置单调校验允许的最大回滚比例（超出则整首回退至原始翻译）
const MAX_ROLLBACK_RATIO = 0.2;

// 冗余纯空行精简：允许视为无停顿的最大间隔（毫秒，严格小于此值才精简）
const PRUNE_MAX_GAP_MS = 4500;
// 冗余纯空行精简：前后非空翻译与紧邻正文锚点的时间匹配容差（毫秒）
const PRUNE_MAIN_MATCH_TOLERANCE_MS = 350;

const PUNCTUATION_AND_SPACE_REGEX =
  /[\s!"#$%&'()*+,\-./:;<=>?@[\]^_`{|}~·！？。，、；：“”‘’（）【】《》〈〉—…～]/g;

const PLACEHOLDER_TEXT_SET = new Set([
  "loading",
  "not available",
  "not availible",
  "not found lyric",
  "暂无歌词",
  "歌詞がありません",
]);

interface NormalizedAnchor {
  time: number;
  norm: string;
  charTimes?: number[];
}

interface BridgedTrEntry {
  trIdx: number;
  bridgeIdx: number;
  origTime: number;
  bridgeNorm: string;
  isEmptyTr: boolean;
}

/**
 * 去除歌词行内的时间标签、空白与标点，提取用于文本比对的标准化字符串
 */
export function normalizeLyricText(text: string): string {
  if (!text) return "";
  return text
    .replace(/&nbsp;|\u00A0/g, " ")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\(\d+,\d+(?:,\d+)?\)/g, "")
    .replace(/<-?\d[\d:.,\s-]*>/g, "")
    .replace(/\{[^}]*\}/g, "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(PUNCTUATION_AND_SPACE_REGEX, "");
}

/**
 * 将歌词 URL 转换为纯普通逐行 LRC URL（dwrc=false 且移除 trlrc 参数）
 */
export function getPlainLrcUrl(rawLrcUrl: string): string {
  if (!rawLrcUrl) return "";
  try {
    const url = new URL(rawLrcUrl);
    url.searchParams.delete("trlrc");
    if (url.searchParams.has("dwrc")) {
      url.searchParams.set("dwrc", "false");
    }
    return url.toString();
  } catch {
    let target = rawLrcUrl.replace(/([?&])trlrc=[^&]*/g, "$1");
    target = target.replace(/([?&])dwrc=[^&]*/g, "$1dwrc=false");
    return target.replace(/[?&]+$/, "").replace(/\?&/, "?");
  }
}

/**
 * 为翻译歌词整体施加时间偏移（用于同步跨平台偷歌词的全局 offset）
 */
export function shiftTranslationLines(
  lines: TranslationLrcLine[],
  offsetMs: number,
): TranslationLrcLine[] {
  if (!lines.length || !offsetMs) return lines;
  return lines.map((line) => ({
    time: Math.max(0, Math.round(line.time + offsetMs)),
    text: line.text,
    ...(line.emptyKind ? { emptyKind: line.emptyKind } : {}),
  }));
}

/**
 * 从原始 LRC 文本解析桥接用锚点数组（自动静默剔除元数据行，避免密集元数据污染）
 */
export async function parseBridgeLrcLines(
  rawLrcText: string,
  timeOffsetMs = 0,
  songMeta?: SongMeta,
): Promise<MainLyricAnchor[]> {
  if (!rawLrcText || typeof rawLrcText !== "string") return [];

  const cleanedText = await removeLyricMetadata(rawLrcText, true, songMeta, true);
  if (!cleanedText.trim()) return [];

  const lines = cleanedText.split(/\r?\n/);
  const result: MainLyricAnchor[] = [];
  const lrcTimeRegex = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  const msBracketRegex = /^\[(\d+),\s*(\d+)\]/;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (/^\[[a-z]+:[^\]]*\]$/i.test(trimmed)) continue;

    const times: number[] = [];
    lrcTimeRegex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = lrcTimeRegex.exec(trimmed)) !== null) {
      const minutes = parseInt(match[1], 10);
      const seconds = parseInt(match[2], 10);
      const ms = match[3] ? parseInt(match[3].padEnd(3, "0").slice(0, 3), 10) : 0;
      times.push(minutes * 60 * 1000 + seconds * 1000 + ms);
    }

    let text = "";
    if (times.length > 0) {
      text = trimmed.replace(lrcTimeRegex, "").trim();
      if (
        /^(?:\[(?:ti|ar|al|by|offset|ch|re|ve|au|la|length|hash|sign|total|qq|id):[^\]]*\]\s*)+$/i.test(
          text,
        )
      ) {
        continue;
      }
    } else {
      const msMatch = trimmed.match(msBracketRegex);
      if (msMatch) {
        times.push(parseInt(msMatch[1], 10));
        text = trimmed
          .slice(msMatch[0].length)
          .replace(/\(\d+,\d+(?:,\d+)?\)/g, "")
          .trim();
      }
    }

    if (!times.length || !text) continue;
    if (
      PLACEHOLDER_TEXT_SET.has(text.toLowerCase()) ||
      isInstrumentalLyric(text) ||
      isInterludeMarkerText(text)
    )
      continue;

    for (const t of times) {
      result.push({
        time: Math.max(0, Math.round(t + timeOffsetMs)),
        text,
      });
    }
  }

  result.sort((a, b) => a.time - b.time);
  return result;
}

/**
 * 过滤掉锚点列表中的元数据行（仅作用于对齐锚点副本，不影响界面展示）
 */
async function stripMetadataFromAnchors(
  anchors: MainLyricAnchor[],
  songMeta?: SongMeta,
): Promise<MainLyricAnchor[]> {
  if (!anchors.length) return [];

  const syntheticLrc = anchors
    .map((item, idx) => `[${idx},0]${item.text.replace(/\r?\n/g, " ")}`)
    .join("\n");

  const cleaned = await removeLyricMetadata(syntheticLrc, true, songMeta, true);
  if (!cleaned.trim()) return [];

  const keptIndices = new Set<number>();
  for (const line of cleaned.split(/\r?\n/)) {
    const m = line.match(/^\[(\d+),0\]/);
    if (m) {
      keptIndices.add(parseInt(m[1], 10));
    }
  }

  return anchors.filter((_, idx) => keptIndices.has(idx));
}

/**
 * 判断逐行歌词首行是否为 Player.vue 自动前置插入的 [0, "歌名 - 歌手"] 标题占位行
 */
function isSyntheticTitleBanner(timeMs: number, text: string, songMeta?: SongMeta): boolean {
  if (timeMs !== 0 || !songMeta) return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  const title = songMeta.title?.trim() || "";
  const artist = songMeta.artist?.trim() || "";
  const combined = title && artist ? `${title} - ${artist}` : title || artist;
  return Boolean(combined && trimmed === combined);
}

/**
 * 从当前生效的正文歌词（逐字 DWRC 或逐行 LRC）提取干净的正文锚点及空行/结束时间元信息
 */
export async function extractMainLyricData(
  source: MainLyricSourcePayload,
  songMeta?: SongMeta,
  alreadyMetadataRemoved = false,
): Promise<ExtractedMainLyricData> {
  const rawAnchors: MainLyricAnchor[] = [];
  const emptyTimes: number[] = [];

  if (source.kind === "dwrc") {
    for (const item of source.dwrc) {
      if (!Array.isArray(item) || typeof item[0] !== "number" || !Array.isArray(item[2])) {
        continue;
      }
      const startMs = Math.max(0, Math.round(item[0]));
      const stack = item[2];
      const charTimes: number[] = [];
      let rawCombinedText = "";
      for (const w of stack) {
        const tokenText = typeof w?.[1] === "string" ? w[1].replace(/&nbsp;|\u00A0/g, " ") : "";
        if (!tokenText) continue;
        rawCombinedText += tokenText;
        const pos = w?.[0];
        const wordStartMs =
          Array.isArray(pos) && typeof pos[0] === "number" && isFinite(pos[0])
            ? Math.max(0, Math.round(pos[0]))
            : startMs;
        const tokenNorm = normalizeLyricText(tokenText);
        for (let c = 0; c < tokenNorm.length; c++) {
          charTimes.push(wordStartMs);
        }
      }
      const text = rawCombinedText.trim();
      if (
        !text ||
        PLACEHOLDER_TEXT_SET.has(text.toLowerCase()) ||
        isInstrumentalLyric(text) ||
        isInterludeMarkerText(text)
      ) {
        continue;
      }

      // 计算该行最后一个字的精确结束时间（若逐字栈异常则回退到行 start + duration）
      let endMs: number | undefined;
      for (let wIdx = stack.length - 1; wIdx >= 0; wIdx--) {
        const pos = stack[wIdx]?.[0];
        if (
          Array.isArray(pos) &&
          typeof pos[0] === "number" &&
          typeof pos[1] === "number" &&
          isFinite(pos[0]) &&
          isFinite(pos[1])
        ) {
          endMs = Math.max(startMs, Math.round(pos[0] + Math.max(0, pos[1])));
          break;
        }
      }
      if (endMs === undefined && typeof item[1] === "number" && isFinite(item[1]) && item[1] >= 0) {
        endMs = Math.max(startMs, Math.round(startMs + item[1]));
      }

      rawAnchors.push({
        time: startMs,
        text,
        ...(endMs !== undefined ? { end: endMs } : {}),
        ...(charTimes.length > 0 ? { charTimes } : {}),
      });
    }
  } else {
    for (let i = 0; i < source.lyrics.length; i++) {
      const tuple = source.lyrics[i];
      if (!Array.isArray(tuple) || typeof tuple[0] !== "number" || typeof tuple[1] !== "string") {
        continue;
      }
      const timeMs = Math.max(0, Math.round(tuple[0] * 1000));
      const text = tuple[1].trim();
      if (!text) {
        emptyTimes.push(timeMs);
        continue;
      }
      if (i === 0 && isSyntheticTitleBanner(timeMs, text, songMeta)) continue;
      if (
        PLACEHOLDER_TEXT_SET.has(text.toLowerCase()) ||
        isInstrumentalLyric(text) ||
        isInterludeMarkerText(text)
      )
        continue;
      rawAnchors.push({ time: timeMs, text });
    }
  }

  emptyTimes.sort((a, b) => a - b);

  if (!rawAnchors.length) {
    return { anchors: [], emptyTimes, isDwrc: source.kind === "dwrc" };
  }

  rawAnchors.sort((a, b) => a.time - b.time);

  // 即便用户关闭了移除元数据开关，对齐锚点依然强制剔除元数据，彻底杜绝翻译误吸到元数据行
  const finalAnchors = alreadyMetadataRemoved
    ? rawAnchors
    : await stripMetadataFromAnchors(rawAnchors, songMeta);

  return {
    anchors: finalAnchors,
    emptyTimes,
    isDwrc: source.kind === "dwrc",
  };
}

/**
 * 从当前生效的正文歌词（逐字 DWRC 或逐行 LRC）提取干净的正文锚点
 */
export async function extractMainAnchors(
  source: MainLyricSourcePayload,
  songMeta?: SongMeta,
  alreadyMetadataRemoved = false,
): Promise<MainLyricAnchor[]> {
  const { anchors } = await extractMainLyricData(source, songMeta, alreadyMetadataRemoved);
  return anchors;
}

/**
 * 计算两段标准化歌词文本的 Dice 双字符相似度 (0 ~ 1)
 */
export function computeTextSimilarity(normA: string, normB: string): number {
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;
  if (normA.length < 2 || normB.length < 2) return 0;

  const bigramsA = new Map<string, number>();
  for (let i = 0; i < normA.length - 1; i++) {
    const bg = normA.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) || 0) + 1);
  }

  let overlap = 0;
  for (let i = 0; i < normB.length - 1; i++) {
    const bg = normB.slice(i, i + 2);
    const count = bigramsA.get(bg);
    if (count && count > 0) {
      overlap++;
      bigramsA.set(bg, count - 1);
    }
  }

  return (2 * overlap) / (normA.length - 1 + (normB.length - 1));
}

/**
 * 计算非空翻译行与正文锚点之间的直接时间戳命中率（用于快速跳过与按需拉取判断）
 */
export function computeDirectTimestampMatchRatio(
  trLines: TranslationLrcLine[],
  mainAnchors: MainLyricAnchor[],
  toleranceMs = 50,
): number {
  if (!trLines.length || !mainAnchors.length) return 0;

  let nonEmptyTotal = 0;
  let directHits = 0;

  for (const tr of trLines) {
    if (!tr.text) continue;
    nonEmptyTotal++;

    // 二分查找最接近 tr.time 的正文锚点
    let lo = 0;
    let hi = mainAnchors.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (mainAnchors[mid].time < tr.time) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }

    const diffCur = Math.abs(mainAnchors[lo].time - tr.time);
    const diffPrev = lo > 0 ? Math.abs(mainAnchors[lo - 1].time - tr.time) : Infinity;
    if (Math.min(diffCur, diffPrev) <= toleranceMs) {
      directHits++;
    }
  }

  return nonEmptyTotal > 0 ? directHits / nonEmptyTotal : 0;
}

/**
 * 利用唯一原文行估算全局中位偏移（用于兼容 AMLL 或跨源存在整体前奏差的情况）
 */
function estimateGlobalOffsetMs(
  paired: BridgedTrEntry[],
  mainNorms: NormalizedAnchor[],
): number | null {
  const pairedCounts = new Map<string, number>();
  for (const p of paired) {
    if (p.bridgeNorm.length >= 4) {
      pairedCounts.set(p.bridgeNorm, (pairedCounts.get(p.bridgeNorm) || 0) + 1);
    }
  }

  const mainUniqueTime = new Map<string, number>();
  const mainDuplicate = new Set<string>();
  for (const m of mainNorms) {
    if (m.norm.length < 4) continue;
    if (mainDuplicate.has(m.norm)) continue;
    if (mainUniqueTime.has(m.norm)) {
      mainUniqueTime.delete(m.norm);
      mainDuplicate.add(m.norm);
    } else {
      mainUniqueTime.set(m.norm, m.time);
    }
  }

  const deltas: number[] = [];
  for (const p of paired) {
    if (pairedCounts.get(p.bridgeNorm) !== 1) continue;
    const mainTime = mainUniqueTime.get(p.bridgeNorm);
    if (mainTime !== undefined) {
      deltas.push(mainTime - p.origTime);
    }
  }

  // 若 1 对 1 唯一样本不足（例如整首歌曲几乎全员 2 合 1 / 1 拆 2），回退尝试连续 2 句精确拼接唯一样本
  if (deltas.length < 2) {
    for (let i = 0; i + 1 < paired.length; i++) {
      const a = paired[i];
      const b = paired[i + 1];
      if (b.bridgeIdx !== a.bridgeIdx + 1) continue;
      if (b.origTime - a.origTime < 0 || b.origTime - a.origTime > MAX_MERGE_SPAN_MS) continue;
      const merged = a.bridgeNorm + b.bridgeNorm;
      if (merged.length < MIN_MERGE_TEXT_LEN) continue;
      const mainTime = mainUniqueTime.get(merged);
      if (mainTime !== undefined) {
        deltas.push(mainTime - a.origTime);
      }
    }
  }
  if (deltas.length < 2) {
    const mainPairUniqueTime = new Map<string, number>();
    const mainPairDuplicate = new Set<string>();
    for (let i = 0; i + 1 < mainNorms.length; i++) {
      const a = mainNorms[i];
      const b = mainNorms[i + 1];
      if (b.time - a.time < 0 || b.time - a.time > MAX_MERGE_SPAN_MS) continue;
      const merged = a.norm + b.norm;
      if (merged.length < MIN_MERGE_TEXT_LEN || mainPairDuplicate.has(merged)) continue;
      if (mainPairUniqueTime.has(merged)) {
        mainPairUniqueTime.delete(merged);
        mainPairDuplicate.add(merged);
      } else {
        mainPairUniqueTime.set(merged, a.time);
      }
    }
    for (const p of paired) {
      if (pairedCounts.get(p.bridgeNorm) !== 1) continue;
      const mainTime = mainPairUniqueTime.get(p.bridgeNorm);
      if (mainTime !== undefined) {
        deltas.push(mainTime - p.origTime);
      }
    }
  }

  if (deltas.length < 2) return 0;

  deltas.sort((a, b) => a - b);
  const mid = deltas.length >> 1;
  const median =
    deltas.length % 2 === 1 ? deltas[mid] : Math.round((deltas[mid - 1] + deltas[mid]) / 2);

  if (Math.abs(median) > MAX_GLOBAL_OFFSET_MS) {
    return null;
  }
  return median;
}

/**
 * 1 对多精确合并校验（本源 1 句长翻译 <-> 正文连续 k=2..3 句拆分行）：
 * - 拼接后必须一字不差完全相等且总长 >= MIN_MERGE_TEXT_LEN
 * - 正文分段跨度 <= MAX_MERGE_SPAN_MS，且首句时间落在全局偏移窗内
 * - 命中时返回首句时间差（毫秒），否则返回 -1
 */
function matchOneToManyMain(
  bridgeEntry: BridgedTrEntry,
  normMain: NormalizedAnchor[],
  startMainIdx: number,
  k: number,
  globalOffsetMs: number,
): number {
  const target = bridgeEntry.bridgeNorm;
  if (target.length < MIN_MERGE_TEXT_LEN) return -1;
  const firstMain = normMain[startMainIdx];
  const lastMain = normMain[startMainIdx + k - 1];
  const span = lastMain.time - firstMain.time;
  if (span < 0 || span > MAX_MERGE_SPAN_MS) return -1;

  const timeDiff = Math.abs(bridgeEntry.origTime + globalOffsetMs - firstMain.time);
  if (timeDiff > MAX_DP_TIME_DIFF_MS) return -1;

  let pos = 0;
  for (let s = 0; s < k; s++) {
    const part = normMain[startMainIdx + s].norm;
    if (!part || pos + part.length > target.length || !target.startsWith(part, pos)) {
      return -1;
    }
    pos += part.length;
  }
  return pos === target.length ? timeDiff : -1;
}

/**
 * 多对一精确合并校验与逐字首字时间解析（本源连续 k=2..3 句拆开翻译 <-> 正文 1 句合并逐字行）：
 * - 仅当正文为逐字模式且 charTimes 完整有效时启用
 * - k 条桥接项必须在原 LRC 中严格连续，且其间没有未桥接的非空翻译行
 * - 拼接后必须与正文合并行一字不差完全相等
 * - 从 charTimes 取出每一子句首字的精确起唱时间，要求严格递增（间隔 >= 100ms）且每段都在时间窗内；
 *   任意一条校验不通过则放弃该合并匹配，确保绝不产生时间塌缩或错位
 */
function resolveManyToOneSplitTimes(
  paired: BridgedTrEntry[],
  startPairedIdx: number,
  k: number,
  mainAnchor: NormalizedAnchor,
  globalOffsetMs: number,
  nonEmptyTrPrefixSum: Int32Array,
): { times: number[]; avgTimeDiff: number } | null {
  const target = mainAnchor.norm;
  const charTimes = mainAnchor.charTimes;
  if (!charTimes || charTimes.length !== target.length || target.length < MIN_MERGE_TEXT_LEN) {
    return null;
  }

  const firstEntry = paired[startPairedIdx];
  const lastEntry = paired[startPairedIdx + k - 1];
  const origSpan = lastEntry.origTime - firstEntry.origTime;
  if (origSpan < 0 || origSpan > MAX_MERGE_SPAN_MS) {
    return null;
  }

  // 校验连续桥接下标 + 区间内无遗漏的非空翻译行
  let groupNonEmptyCount = 0;
  let pos = 0;
  const offsets: number[] = new Array(k);
  for (let s = 0; s < k; s++) {
    const entry = paired[startPairedIdx + s];
    if (s > 0 && entry.bridgeIdx !== firstEntry.bridgeIdx + s) {
      return null;
    }
    if (!entry.isEmptyTr) groupNonEmptyCount++;
    const part = entry.bridgeNorm;
    if (!part || pos + part.length > target.length || !target.startsWith(part, pos)) {
      return null;
    }
    offsets[s] = pos;
    pos += part.length;
  }
  if (pos !== target.length) {
    return null;
  }

  const totalNonEmptyInSpan =
    nonEmptyTrPrefixSum[lastEntry.trIdx + 1] - nonEmptyTrPrefixSum[firstEntry.trIdx];
  if (totalNonEmptyInSpan !== groupNonEmptyCount) {
    return null;
  }

  // 提取并严格校验每个子句的逐字精确起唱时间
  const times: number[] = new Array(k);
  let totalDiff = 0;
  for (let s = 0; s < k; s++) {
    const t = s === 0 ? mainAnchor.time : charTimes[offsets[s]];
    if (s > 0 && t - times[s - 1] < MIN_SPLIT_SUBLINE_GAP_MS) {
      return null;
    }
    const diff = Math.abs(paired[startPairedIdx + s].origTime + globalOffsetMs - t);
    if (diff > MAX_DP_TIME_DIFF_MS) {
      return null;
    }
    times[s] = t;
    totalDiff += diff;
  }

  return { times, avgTimeDiff: totalDiff / k };
}

function buildSkippedResult(
  baseTrLines: TranslationLrcLine[],
  reason: string,
  bridgedCount = 0,
  matchedCount = 0,
  rolledBackCount = 0,
): TranslationAlignResult {
  const stats: TranslationAlignStats = {
    aligned: false,
    reason,
    totalCount: baseTrLines.length,
    bridgedCount,
    matchedCount,
    adjustedCount: 0,
    rolledBackCount,
    maxShiftMs: 0,
    avgShiftMs: 0,
  };
  return { lines: baseTrLines, stats };
}

/**
 * 执行三方文本桥接对齐与后置严格单调性校验
 *
 * @param baseTrLines 原始未对齐的翻译歌词行（按时间升序，不会被原地修改）
 * @param mainAnchors 当前正在展示的正文歌词锚点（已清洗元数据与占位符）
 * @param bridgeLines 与当前翻译同源的普通逐行 LRC 锚点（已清洗元数据）
 */
export function alignTranslationLrc(
  baseTrLines: TranslationLrcLine[],
  mainAnchors: MainLyricAnchor[],
  bridgeLines: MainLyricAnchor[],
): TranslationAlignResult {
  if (!baseTrLines.length || !mainAnchors.length || !bridgeLines.length) {
    return buildSkippedResult(baseTrLines, "insufficient_data");
  }

  // 快速路径：非空翻译行绝大多数已精确落在正文时间轴上，直接跳过
  const directRatio = computeDirectTimestampMatchRatio(
    baseTrLines,
    mainAnchors,
    ALREADY_ALIGNED_TOLERANCE_MS,
  );
  if (directRatio >= ALREADY_ALIGNED_RATIO) {
    return buildSkippedResult(baseTrLines, "already_aligned");
  }

  // 预处理桥接 LRC 与正文锚点的标准化文本
  const normBridge: NormalizedAnchor[] = [];
  for (const item of bridgeLines) {
    const norm = normalizeLyricText(item.text);
    if (norm) {
      normBridge.push({ time: item.time, norm });
    }
  }

  const normMain: NormalizedAnchor[] = [];
  for (const item of mainAnchors) {
    const norm = normalizeLyricText(item.text);
    if (norm) {
      const validCharTimes =
        item.charTimes && item.charTimes.length === norm.length ? item.charTimes : undefined;
      normMain.push({
        time: item.time,
        norm,
        ...(validCharTimes ? { charTimes: validCharTimes } : {}),
      });
    }
  }

  if (!normBridge.length || !normMain.length) {
    return buildSkippedResult(baseTrLines, "empty_normalized_anchors");
  }

  // 阶段一：翻译行 --(精确时间戳 <= 50ms)--> 同源桥接 LRC
  const paired: BridgedTrEntry[] = [];
  let nonEmptyTotal = 0;
  let nonEmptyBridged = 0;
  let lastUsedBridgeIdx = -1;
  const nonEmptyTrPrefixSum = new Int32Array(baseTrLines.length + 1);

  for (let j = 0; j < baseTrLines.length; j++) {
    const tr = baseTrLines[j];
    const isEmptyTr = !tr.text;
    nonEmptyTrPrefixSum[j + 1] = nonEmptyTrPrefixSum[j] + (isEmptyTr ? 0 : 1);
    if (!isEmptyTr) nonEmptyTotal++;

    const minTime = tr.time - BRIDGE_TIME_TOLERANCE_MS;
    const maxTime = tr.time + BRIDGE_TIME_TOLERANCE_MS;

    // 二分定位第一个 time >= minTime 的桥接行
    let lo = 0;
    let hi = normBridge.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (normBridge[mid].time < minTime) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }

    const isSameTimestampAsPrev = j > 0 && baseTrLines[j - 1].time === tr.time;
    const hasPairedSameTimestamp =
      isSameTimestampAsPrev || (j + 1 < baseTrLines.length && baseTrLines[j + 1].time === tr.time);
    const startIdx = isSameTimestampAsPrev ? Math.max(lo, lastUsedBridgeIdx + 1) : lo;

    let bestIdx = -1;
    let bestDiff = Infinity;
    let isAmbiguous = false;

    for (let b = startIdx; b < normBridge.length && normBridge[b].time <= maxTime; b++) {
      const diff = Math.abs(normBridge[b].time - tr.time);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = b;
        isAmbiguous = false;
      } else if (
        diff === bestDiff &&
        bestIdx !== -1 &&
        normBridge[b].norm !== normBridge[bestIdx].norm
      ) {
        // 同距离出现两条不同文本的桥接行：若非同时间戳双声部成对行，则视为歧义跳过
        if (!hasPairedSameTimestamp) {
          isAmbiguous = true;
        }
      }
    }

    if (bestIdx !== -1 && !isAmbiguous) {
      lastUsedBridgeIdx = bestIdx;
      paired.push({
        trIdx: j,
        bridgeIdx: bestIdx,
        origTime: tr.time,
        bridgeNorm: normBridge[bestIdx].norm,
        isEmptyTr,
      });
      if (!isEmptyTr) nonEmptyBridged++;
    }
  }

  if (
    nonEmptyTotal === 0 ||
    nonEmptyBridged < Math.min(2, nonEmptyTotal) ||
    nonEmptyBridged / nonEmptyTotal < MIN_BRIDGE_COVERAGE
  ) {
    return buildSkippedResult(baseTrLines, "low_bridge_coverage", paired.length);
  }

  // 阶段二：估算全局中位偏移（用于确定文本匹配的时间窗中心）
  const globalOffsetMs = estimateGlobalOffsetMs(paired, normMain);
  if (globalOffsetMs === null) {
    return buildSkippedResult(baseTrLines, "excessive_global_offset", paired.length);
  }

  // 阶段三：桥接原文 --(高置信度文本相似度 + 保序 DP，支持 1对1 与严格精确跨行 1对多/多对1)--> 当前正文
  const P = paired.length;
  const M = normMain.length;
  if ((P + 1) * (M + 1) > MAX_DP_CELLS) {
    return buildSkippedResult(baseTrLines, "lyric_too_large", paired.length);
  }

  const cols = M + 1;
  const dp = new Float64Array((P + 1) * cols);
  // 0: 跳过正文行(左), 1: 跳过翻译行(上), 2: 1对1匹配,
  // 3: 1对2(源合/正文拆), 4: 1对3(源合/正文拆), 5: 2对1(源拆/正文合), 6: 3对1(源拆/正文合)
  const back = new Uint8Array((P + 1) * cols);

  for (let p = 0; p < P; p++) {
    const pRow = p * cols;
    const nextRow = (p + 1) * cols;
    const pairedEntry = paired[p];
    const targetTime = pairedEntry.origTime + globalOffsetMs;
    const bridgeNorm = pairedEntry.bridgeNorm;
    const bridgeFirstCode = bridgeNorm.charCodeAt(0);

    for (let i = 0; i < M; i++) {
      // 默认选择：跳过正文或跳过翻译，取高分者
      let bestScore = dp[nextRow + i]; // skip main[i]
      let choice = 0;

      const skipTrScore = dp[pRow + i + 1]; // skip paired[p]
      if (skipTrScore > bestScore) {
        bestScore = skipTrScore;
        choice = 1;
      }

      const mainAnchor = normMain[i];
      const mainNorm = mainAnchor.norm;

      // 1 对 1：仅在合理时间窗口内计算文本相似度，避免跨段重复副歌误连且保持极低开销
      const timeDiff = Math.abs(targetTime - mainAnchor.time);
      if (timeDiff <= MAX_DP_TIME_DIFF_MS) {
        const sim = computeTextSimilarity(bridgeNorm, mainNorm);
        if (sim >= MIN_TEXT_SIMILARITY) {
          const matchScore = dp[pRow + i] + 10000 + sim * 5000 - timeDiff;
          if (matchScore > bestScore) {
            bestScore = matchScore;
            choice = 2;
          }
        }
      }

      // 1 对多（k = 2..MAX_MERGE_LINES）：本源 1 句长翻译 <-> 正文连续 k 句拆分行（必须精确拼接一致）
      if (bridgeNorm.length > mainNorm.length) {
        const maxK = Math.min(MAX_MERGE_LINES, i + 1);
        for (let k = 2; k <= maxK; k++) {
          const startMainIdx = i - k + 1;
          if (normMain[startMainIdx].norm.charCodeAt(0) !== bridgeFirstCode) continue;
          const mergeTimeDiff = matchOneToManyMain(
            pairedEntry,
            normMain,
            startMainIdx,
            k,
            globalOffsetMs,
          );
          if (mergeTimeDiff >= 0) {
            const mergeScore = dp[pRow + startMainIdx] + 15000 - mergeTimeDiff;
            if (mergeScore > bestScore) {
              bestScore = mergeScore;
              choice = k + 1; // k=2 -> 3, k=3 -> 4
            }
          }
        }
      }

      // 多对 1（k = 2..MAX_MERGE_LINES）：本源连续 k 句拆开翻译 <-> 正文 1 句合并逐字行（必须精确拼接且字级起唱严格递增）
      if (mainAnchor.charTimes && mainNorm.length > bridgeNorm.length) {
        const mainFirstCode = mainNorm.charCodeAt(0);
        const maxK = Math.min(MAX_MERGE_LINES, p + 1);
        for (let k = 2; k <= maxK; k++) {
          const startPairedIdx = p - k + 1;
          if (paired[startPairedIdx].bridgeNorm.charCodeAt(0) !== mainFirstCode) continue;
          const splitRes = resolveManyToOneSplitTimes(
            paired,
            startPairedIdx,
            k,
            mainAnchor,
            globalOffsetMs,
            nonEmptyTrPrefixSum,
          );
          if (splitRes) {
            const mergeScore = dp[startPairedIdx * cols + i] + 15000 - splitRes.avgTimeDiff;
            if (mergeScore > bestScore) {
              bestScore = mergeScore;
              choice = k + 3; // k=2 -> 5, k=3 -> 6
            }
          }
        }
      }

      dp[nextRow + i + 1] = bestScore;
      back[nextRow + i + 1] = choice;
    }
  }

  // 回溯恢复严格递增的匹配结果
  const matchedMainTime = new Map<number, number>();
  let curP = P;
  let curI = M;
  while (curP > 0 && curI > 0) {
    const move = back[curP * cols + curI];
    if (move === 2) {
      matchedMainTime.set(paired[curP - 1].trIdx, normMain[curI - 1].time);
      curP--;
      curI--;
    } else if (move === 3 || move === 4) {
      const k = move - 1;
      matchedMainTime.set(paired[curP - 1].trIdx, normMain[curI - k].time);
      curP -= 1;
      curI -= k;
    } else if (move === 5 || move === 6) {
      const k = move - 3;
      const startPairedIdx = curP - k;
      const splitRes = resolveManyToOneSplitTimes(
        paired,
        startPairedIdx,
        k,
        normMain[curI - 1],
        globalOffsetMs,
        nonEmptyTrPrefixSum,
      );
      if (splitRes) {
        for (let s = 0; s < k; s++) {
          matchedMainTime.set(paired[startPairedIdx + s].trIdx, splitRes.times[s]);
        }
      }
      curP -= k;
      curI -= 1;
    } else if (move === 1) {
      curP--;
    } else {
      curI--;
    }
  }

  const matchedCount = matchedMainTime.size;
  if (matchedCount === 0) {
    return buildSkippedResult(baseTrLines, "no_text_matches", paired.length, 0);
  }

  // 阶段四：后置严格单调性校验与冲突自动回滚（绝不允许时间轴倒挂或非空行塌缩碰撞）
  const n = baseTrLines.length;
  const adjustedTimes = new Float64Array(n);
  const isModified = new Uint8Array(n);

  for (let j = 0; j < n; j++) {
    const newTime = matchedMainTime.get(j);
    if (newTime !== undefined && newTime !== baseTrLines[j].time) {
      adjustedTimes[j] = newTime;
      isModified[j] = 1;
    } else {
      adjustedTimes[j] = baseTrLines[j].time;
      isModified[j] = 0;
    }
  }

  let rolledBackCount = 0;
  let changed = true;
  let guardIter = 0;

  while (changed && guardIter <= n) {
    changed = false;
    guardIter++;

    for (let j = 0; j < n - 1; j++) {
      const origStrictlyLess = baseTrLines[j].time < baseTrLines[j + 1].time;
      const bothNonEmpty = Boolean(baseTrLines[j].text) && Boolean(baseTrLines[j + 1].text);
      const isInverted = adjustedTimes[j] > adjustedTimes[j + 1];
      const isCollapsed =
        origStrictlyLess && bothNonEmpty && adjustedTimes[j] === adjustedTimes[j + 1];

      if (!isInverted && !isCollapsed) continue;

      if (isModified[j] && !isModified[j + 1]) {
        adjustedTimes[j] = baseTrLines[j].time;
        isModified[j] = 0;
        rolledBackCount++;
        changed = true;
      } else if (!isModified[j] && isModified[j + 1]) {
        adjustedTimes[j + 1] = baseTrLines[j + 1].time;
        isModified[j + 1] = 0;
        rolledBackCount++;
        changed = true;
      } else if (isModified[j] && isModified[j + 1]) {
        // 两者均被调整却仍发生碰撞（例如正文锚点存在同时间戳双声部），回滚位移更大的一侧
        const shiftCur = Math.abs(adjustedTimes[j] - baseTrLines[j].time);
        const shiftNext = Math.abs(adjustedTimes[j + 1] - baseTrLines[j + 1].time);
        const revertIdx = shiftCur >= shiftNext ? j : j + 1;
        adjustedTimes[revertIdx] = baseTrLines[revertIdx].time;
        isModified[revertIdx] = 0;
        rolledBackCount++;
        changed = true;
      }
    }
  }

  // 安全熔断：若触发了过多回滚，说明歌词结构异常，整首放弃校准并原样保留
  if (rolledBackCount > 0 && rolledBackCount / matchedCount > MAX_ROLLBACK_RATIO) {
    return buildSkippedResult(
      baseTrLines,
      "excessive_rollbacks",
      paired.length,
      matchedCount,
      rolledBackCount,
    );
  }

  let adjustedCount = 0;
  let maxShiftMs = 0;
  let totalShiftMs = 0;

  const alignedLines: TranslationLrcLine[] = new Array(n);
  for (let j = 0; j < n; j++) {
    const finalTime = adjustedTimes[j];
    if (isModified[j]) {
      const shift = Math.abs(finalTime - baseTrLines[j].time);
      adjustedCount++;
      totalShiftMs += shift;
      if (shift > maxShiftMs) maxShiftMs = shift;
    }
    alignedLines[j] = {
      time: finalTime,
      text: baseTrLines[j].text,
      ...(baseTrLines[j].emptyKind ? { emptyKind: baseTrLines[j].emptyKind } : {}),
    };
  }

  const avgShiftMs = adjustedCount > 0 ? Math.round(totalShiftMs / adjustedCount) : 0;

  return {
    lines: alignedLines,
    stats: {
      aligned: adjustedCount > 0,
      reason: adjustedCount > 0 ? "ok" : "no_shift_needed",
      totalCount: n,
      bridgedCount: paired.length,
      matchedCount,
      adjustedCount,
      rolledBackCount,
      maxShiftMs: Math.round(maxShiftMs),
      avgShiftMs,
    },
  };
}

/**
 * 二分查找最接近目标时间戳的正文锚点下标
 */
function findClosestAnchorIndex(anchors: MainLyricAnchor[], targetTime: number): number {
  let lo = 0;
  let hi = anchors.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (anchors[mid].time < targetTime) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (
    lo > 0 &&
    Math.abs(anchors[lo - 1].time - targetTime) <= Math.abs(anchors[lo].time - targetTime)
  ) {
    return lo - 1;
  }
  return lo;
}

/**
 * 判断升序时间戳数组中是否存在严格落于 (minExclusive, maxExclusive) 之间的元素
 */
function hasTimeStrictlyBetween(
  sortedTimes: number[],
  minExclusive: number,
  maxExclusive: number,
): boolean {
  if (!sortedTimes.length || maxExclusive <= minExclusive) return false;
  let lo = 0;
  let hi = sortedTimes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sortedTimes[mid] <= minExclusive) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo < sortedTimes.length && sortedTimes[lo] < maxExclusive;
}

/**
 * 零失误精简翻译歌词中多余的短停顿纯空行（如 QQ 音乐自动插入的句尾清屏空行）
 *
 * 仅当同时满足以下全部条件时才移除空行（任意一条不满足则原样保留）：
 * 1. 该行必须是纯空时间戳行（emptyKind === "blank"），绝不删除 "//" 等显式无翻译占位符；
 * 2. 前后均存在正常非空翻译行（prevTr 与 nextTr），且两者之间不存在任何 "//" 占位符；
 * 3. 在当前生效的正文锚点中，prevTr 与 nextTr 分别精确命中紧邻的连续两行正文（prevMain 与 nextMain），
 *    从而保证两句翻译之间绝不存在未翻译的夹心正文行；
 * 4. 停顿间隔严格小于 4500ms：
 *    - 逐字模式：nextMain.time - prevMain.end < 4500 且 nextTr.time - blank.time < 4500；
 *    - 逐行模式：主歌词在两行间无显式空行 且 nextTr.time - blank.time < 4500。
 */
export function pruneRedundantTranslationBlanks(
  lines: TranslationLrcLine[],
  mainData: ExtractedMainLyricData,
): TranslationBlankPruneResult {
  const anchors = mainData.anchors;
  if (lines.length < 3 || anchors.length < 2) {
    return { lines, removedCount: 0 };
  }

  const n = lines.length;
  const prevNonEmpty = new Int32Array(n).fill(-1);
  const nextNonEmpty = new Int32Array(n).fill(-1);

  let lastTextIdx = -1;
  for (let i = 0; i < n; i++) {
    prevNonEmpty[i] = lastTextIdx;
    if (lines[i].text) {
      lastTextIdx = i;
    }
  }

  let nextTextIdx = -1;
  for (let i = n - 1; i >= 0; i--) {
    nextNonEmpty[i] = nextTextIdx;
    if (lines[i].text) {
      nextTextIdx = i;
    }
  }

  const removeFlags = new Uint8Array(n);
  let removedCount = 0;

  for (let k = 0; k < n; k++) {
    const cur = lines[k];
    // 条件 1：只处理纯空时间戳行，绝不动 "//" 等显式占位符
    if (cur.text !== "" || cur.emptyKind !== "blank") continue;

    // 条件 2：前后都必须有非空翻译（保护前奏与尾奏清屏）
    const prevIdx = prevNonEmpty[k];
    const nextIdx = nextNonEmpty[k];
    if (prevIdx === -1 || nextIdx === -1) continue;

    // 区间内若存在任何显式 "//" 占位符，说明中间包含明确的无翻译段，整段保守保留
    let hasPlaceholderInGap = false;
    for (let m = prevIdx + 1; m < nextIdx; m++) {
      if (lines[m].emptyKind === "placeholder") {
        hasPlaceholderInGap = true;
        break;
      }
    }
    if (hasPlaceholderInGap) continue;

    const prevTr = lines[prevIdx];
    const nextTr = lines[nextIdx];

    // 条件 4a：翻译自身的空白持续时长必须严格 < 4500ms
    const trBlankGapMs = nextTr.time - cur.time;
    if (trBlankGapMs < 0 || trBlankGapMs >= PRUNE_MAX_GAP_MS) continue;

    // 条件 3：主歌词锚点严格紧邻验证（彻底杜绝跳过无翻译正文行）
    const pMainIdx = findClosestAnchorIndex(anchors, prevTr.time);
    const prevMain = anchors[pMainIdx];
    if (Math.abs(prevMain.time - prevTr.time) > PRUNE_MAIN_MATCH_TOLERANCE_MS) continue;
    if (pMainIdx + 1 >= anchors.length) continue;

    const nextMain = anchors[pMainIdx + 1];
    if (nextMain.time <= prevMain.time) continue;
    if (Math.abs(nextMain.time - nextTr.time) > PRUNE_MAIN_MATCH_TOLERANCE_MS) continue;
    if (cur.time < prevMain.time - 50 || cur.time > nextMain.time + 50) continue;

    // 条件 4b：结合当前生效主歌词模式进行停顿复核
    if (mainData.isDwrc) {
      if (typeof prevMain.end !== "number") continue;
      const dwrcGapMs = nextMain.time - prevMain.end;
      if (dwrcGapMs >= PRUNE_MAX_GAP_MS) continue;
    } else {
      if (hasTimeStrictlyBetween(mainData.emptyTimes, prevMain.time, nextMain.time)) continue;
    }

    removeFlags[k] = 1;
    removedCount++;
  }

  if (removedCount === 0) {
    return { lines, removedCount: 0 };
  }

  const pruned: TranslationLrcLine[] = [];
  for (let i = 0; i < n; i++) {
    if (!removeFlags[i]) {
      pruned.push(lines[i]);
    }
  }

  return { lines: pruned, removedCount };
}
