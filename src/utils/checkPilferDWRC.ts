import { removeLyricMetadata } from "@/utils/removeLyricMetadata";
import { isInterludeMarkerText } from "@/utils/lyricInterlude";
import { devLog } from "@/utils/debugLog";
import type { LyricEntry, MatchResult, PilferAlignResult, SongMeta } from "@/typings/player";

const punctuationAndSpace =
  /[\s!"#$%&'()*+,\-.\/:;<=>?@[\]^_`{|}~·！？。，、；：“”‘’（）【】《》〈〉—…～]/g;

// 参与全曲时间轴一致性校验与偏移采样的最小词条长度（跳过极短重复衬词防错配）
const MIN_ALIGN_TEXT_LEN = 4;
// 连续跟唱行的最大前向间隔（毫秒），超过则视为间奏后首行，不优先纳入偏移采样池
const CONTINUOUS_LINE_MAX_GAP_MS = 10000;
// 启用全曲时间轴一致性（坏轴/错版）校验的最少配对行数
const MIN_CONSISTENCY_PAIRS = 4;
// 前后段中位数漂移熔断阈值（毫秒）
const MAX_HEAD_TAIL_DRIFT_MS = 4500;
// 单行偏离全局中位数偏移的异常判定阈值（毫秒）
const OUTLIER_DRIFT_MS = 3000;
// 异常漂移行占比熔断阈值
const MAX_OUTLIER_RATIO = 0.35;
// 单调 DP 对齐的最大单侧行数上限（防止极端异常文件占用过多内存）
const MAX_DP_LINES = 500;
// 双向跨行合并匹配允许的最大连续合并行数（如 1 句拆成 2~4 行，或 2~4 行合并为 1 句）
const MAX_MERGE_LINES = 4;
// 锚点初筛需要连续命中的逻辑歌词单元数
const ANCHOR_TARGET_UNITS = 5;
// 锚点初筛在命中首单元后，单侧允许跳过的额外衬词/过渡行上限
const MAX_ANCHOR_SKIP_LINES = 3;

interface MatchedTimelinePair {
  sourceIdx: number;
  pilferIdx: number;
  sourceStartMs: number;
  pilferStartMs: number;
  delta: number;
  isFirstLine: boolean;
  isContinuous: boolean;
  isMerged: boolean;
}

interface AnchorUnitMatch {
  sourceIdx: number;
  pilferIdx: number;
  sourceCount: number;
  pilferCount: number;
}

interface TimelineEvalResult {
  valid: boolean;
  offset: number;
  reason?: string;
}

const computeMedian = (values: number[]): number => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

/**
 * 检查从 startIdx 起连续 2..maxLines 条词条的归一化文本无缝拼接后，
 * 是否与 target 一字不差完全相等；命中则返回消耗的词条数，否则返回 0。
 */
const findExactMergeCount = (
  target: string,
  entries: LyricEntry[],
  startIdx: number,
  maxLines: number,
): number => {
  if (startIdx >= entries.length) return 0;
  const first = entries[startIdx].normalized;
  if (!first || first.length >= target.length || !target.startsWith(first)) {
    return 0;
  }
  let pos = first.length;
  const limit = Math.min(entries.length, startIdx + maxLines);
  for (let next = startIdx + 1; next < limit; next++) {
    const part = entries[next].normalized;
    if (!part || pos + part.length > target.length || !target.startsWith(part, pos)) {
      return 0;
    }
    pos += part.length;
    if (pos === target.length) {
      return next - startIdx + 1;
    }
  }
  return 0;
};

/**
 * 在当前位置 (curS, curP) 尝试建立单个逻辑歌词单元的精确匹配：
 * 支持 1对1、1对多（源合行/偷拆行）、多对1（源拆行/偷合行）。
 */
const matchDirectAnchorUnit = (
  sourceEntries: LyricEntry[],
  pilferEntries: LyricEntry[],
  curS: number,
  curP: number,
): AnchorUnitMatch | null => {
  if (curS >= sourceEntries.length || curP >= pilferEntries.length) {
    return null;
  }
  const sText = sourceEntries[curS].normalized;
  const pText = pilferEntries[curP].normalized;
  if (!sText || !pText || sText.charCodeAt(0) !== pText.charCodeAt(0)) {
    return null;
  }
  if (sText.length === pText.length) {
    return sText === pText
      ? { sourceIdx: curS, pilferIdx: curP, sourceCount: 1, pilferCount: 1 }
      : null;
  }
  if (sText.length > pText.length) {
    const pCount = findExactMergeCount(sText, pilferEntries, curP, MAX_MERGE_LINES);
    return pCount > 0
      ? { sourceIdx: curS, pilferIdx: curP, sourceCount: 1, pilferCount: pCount }
      : null;
  }
  const sCount = findExactMergeCount(pText, sourceEntries, curS, MAX_MERGE_LINES);
  return sCount > 0
    ? { sourceIdx: curS, pilferIdx: curP, sourceCount: sCount, pilferCount: 1 }
    : null;
};

const matchAnchorUnit = (
  sourceEntries: LyricEntry[],
  pilferEntries: LyricEntry[],
  curS: number,
  curP: number,
  allowSkip: boolean,
): AnchorUnitMatch | null => {
  const direct = matchDirectAnchorUnit(sourceEntries, pilferEntries, curS, curP);
  if (direct) return direct;
  if (!allowSkip) return null;

  for (let skip = 1; skip <= MAX_ANCHOR_SKIP_LINES; skip++) {
    if (curP + skip < pilferEntries.length) {
      const skippedP = matchDirectAnchorUnit(sourceEntries, pilferEntries, curS, curP + skip);
      if (skippedP) return skippedP;
    }
    if (curS + skip < sourceEntries.length) {
      const skippedS = matchDirectAnchorUnit(sourceEntries, pilferEntries, curS + skip, curP);
      if (skippedS) return skippedS;
    }
  }
  return null;
};

/**
 * 在两个歌词词条序列中，从锚点开始按严格单调顺序收集一字不差的正文配对（支持双向跨行合并的 LCS DP）
 * - 支持 1对1、1对多（源合行/偷拆行）、多对1（源拆行/偷合行），合并块以首行时间作为基准
 * - 自动跳过一边多写的 "啦啦啦~" 或局部无法对齐的行，不要求逐行一一对应
 * - 倒推建表 + 正向优先取最早匹配，防止重复副歌在平局时向后错位吸附
 */
const collectMonotonicMatchedPairs = (
  sourceEntries: LyricEntry[],
  pilferEntries: LyricEntry[],
  startS: number,
  startP: number,
): MatchedTimelinePair[] => {
  const n = sourceEntries.length - startS;
  const m = pilferEntries.length - startP;
  if (n <= 0 || m <= 0 || n > MAX_DP_LINES || m > MAX_DP_LINES) {
    return [];
  }

  const cols = m + 1;
  const dp = new Int32Array((n + 1) * cols);

  for (let i = n - 1; i >= 0; i--) {
    const sIdx = startS + i;
    const sEntry = sourceEntries[sIdx];
    const sText = sEntry.normalized;
    const sHasTime = sEntry.startMs !== null;
    const rowOffset = i * cols;
    const nextRowOffset = (i + 1) * cols;

    for (let j = m - 1; j >= 0; j--) {
      const pIdx = startP + j;
      const pEntry = pilferEntries[pIdx];
      const pText = pEntry.normalized;

      let best = dp[nextRowOffset + j];
      const skipP = dp[rowOffset + j + 1];
      if (skipP > best) best = skipP;

      if (sHasTime && pEntry.startMs !== null && sText.charCodeAt(0) === pText.charCodeAt(0)) {
        if (sText.length === pText.length) {
          if (sText.length >= MIN_ALIGN_TEXT_LEN && sText === pText) {
            const candidate = dp[nextRowOffset + j + 1] + 1;
            if (candidate > best) best = candidate;
          }
        } else if (sText.length > pText.length) {
          if (sText.length >= MIN_ALIGN_TEXT_LEN) {
            const pCount = findExactMergeCount(sText, pilferEntries, pIdx, MAX_MERGE_LINES);
            if (pCount > 0 && j + pCount <= m) {
              const candidate = dp[nextRowOffset + j + pCount] + 1;
              if (candidate > best) best = candidate;
            }
          }
        } else if (pText.length >= MIN_ALIGN_TEXT_LEN) {
          const sCount = findExactMergeCount(pText, sourceEntries, sIdx, MAX_MERGE_LINES);
          if (sCount > 0 && i + sCount <= n) {
            const candidate = dp[(i + sCount) * cols + j + 1] + 1;
            if (candidate > best) best = candidate;
          }
        }
      }

      dp[rowOffset + j] = best;
    }
  }

  const pairs: MatchedTimelinePair[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const sIdx = startS + i;
    const pIdx = startP + j;
    const sEntry = sourceEntries[sIdx];
    const pEntry = pilferEntries[pIdx];
    const sText = sEntry.normalized;
    const pText = pEntry.normalized;
    const rowOffset = i * cols;
    const nextRowOffset = (i + 1) * cols;

    let matchedSStep = 0;
    let matchedPStep = 0;

    if (
      sEntry.startMs !== null &&
      pEntry.startMs !== null &&
      sText.charCodeAt(0) === pText.charCodeAt(0)
    ) {
      if (sText.length === pText.length) {
        if (
          sText.length >= MIN_ALIGN_TEXT_LEN &&
          sText === pText &&
          dp[rowOffset + j] === dp[nextRowOffset + j + 1] + 1
        ) {
          matchedSStep = 1;
          matchedPStep = 1;
        }
      } else if (sText.length > pText.length) {
        if (sText.length >= MIN_ALIGN_TEXT_LEN) {
          const pCount = findExactMergeCount(sText, pilferEntries, pIdx, MAX_MERGE_LINES);
          if (
            pCount > 0 &&
            j + pCount <= m &&
            dp[rowOffset + j] === dp[nextRowOffset + j + pCount] + 1
          ) {
            matchedSStep = 1;
            matchedPStep = pCount;
          }
        }
      } else if (pText.length >= MIN_ALIGN_TEXT_LEN) {
        const sCount = findExactMergeCount(pText, sourceEntries, sIdx, MAX_MERGE_LINES);
        if (
          sCount > 0 &&
          i + sCount <= n &&
          dp[rowOffset + j] === dp[(i + sCount) * cols + j + 1] + 1
        ) {
          matchedSStep = sCount;
          matchedPStep = 1;
        }
      }
    }

    if (matchedSStep > 0 && matchedPStep > 0) {
      const sStart = sEntry.startMs!;
      const pStart = pEntry.startMs!;
      const isFirstLine = sIdx === 0 || pIdx === 0;
      const prevSStart = sIdx > 0 ? sourceEntries[sIdx - 1].startMs : null;
      const prevPStart = pIdx > 0 ? pilferEntries[pIdx - 1].startMs : null;
      const isContinuous =
        !isFirstLine &&
        prevSStart !== null &&
        prevPStart !== null &&
        sStart - prevSStart >= 0 &&
        sStart - prevSStart <= CONTINUOUS_LINE_MAX_GAP_MS &&
        pStart - prevPStart >= 0 &&
        pStart - prevPStart <= CONTINUOUS_LINE_MAX_GAP_MS;

      pairs.push({
        sourceIdx: sIdx,
        pilferIdx: pIdx,
        sourceStartMs: sStart,
        pilferStartMs: pStart,
        delta: sStart - pStart,
        isFirstLine,
        isContinuous,
        isMerged: matchedSStep > 1 || matchedPStep > 1,
      });
      i += matchedSStep;
      j += matchedPStep;
    } else if (dp[nextRowOffset + j] >= dp[rowOffset + j + 1]) {
      i++;
    } else {
      j++;
    }
  }

  return pairs;
};

/**
 * 基于单调配对行评估全曲时间轴一致性并计算稳健全局平移量：
 * 1. 计算偏移时优先使用「非首行且非大间奏后首行」的连续跟唱行中位数，避免首行提前入场误差；
 * 2. 若前后段中位数漂移过大或高比例配对行大幅偏离中位数，判定为坏轴/错版并熔断放弃偷取。
 */
const evaluatePilferTimeline = (
  sourceEntries: LyricEntry[],
  pilferEntries: LyricEntry[],
  matchResult: MatchResult,
): TimelineEvalResult => {
  const anchorSourceStart = sourceEntries[matchResult.sourceIdx].startMs ?? 0;
  const anchorPilferStart = pilferEntries[matchResult.pilferIdx].startMs ?? 0;
  const fallbackOffset = anchorSourceStart - anchorPilferStart;

  const pairs = collectMonotonicMatchedPairs(
    sourceEntries,
    pilferEntries,
    matchResult.sourceIdx,
    matchResult.pilferIdx,
  );

  if (pairs.length === 0) {
    return { valid: true, offset: fallbackOffset };
  }

  const nonFirstPairs = pairs.filter((p) => !p.isFirstLine);
  const continuousPairs = pairs.filter((p) => p.isContinuous);

  // 坏轴/错版一致性校验：优先排除首行误差；配对行不足 4 句时不做熔断以免误杀短歌
  const consistencyPairs = nonFirstPairs.length >= MIN_CONSISTENCY_PAIRS ? nonFirstPairs : pairs;

  if (consistencyPairs.length >= MIN_CONSISTENCY_PAIRS) {
    const deltas = consistencyPairs.map((p) => p.delta);
    const refMedian = computeMedian(deltas);
    const segSize = Math.max(2, Math.floor(consistencyPairs.length / 4));
    const headMedian = computeMedian(deltas.slice(0, segSize));
    const tailMedian = computeMedian(deltas.slice(-segSize));
    const headTailDrift = Math.abs(tailMedian - headMedian);

    if (headTailDrift > MAX_HEAD_TAIL_DRIFT_MS) {
      devLog(
        "DWRC-Match",
        `时间轴一致性校验失败(首尾段漂移过大): 配对=${consistencyPairs.length} 首段中位=${headMedian}ms 尾段中位=${tailMedian}ms 漂移=${headTailDrift}ms (阈值=${MAX_HEAD_TAIL_DRIFT_MS}ms)，放弃偷取`,
      );
      return { valid: false, offset: 0, reason: "head_tail_drift" };
    }

    const outlierCount = deltas.filter((d) => Math.abs(d - refMedian) > OUTLIER_DRIFT_MS).length;
    const outlierRatio = outlierCount / deltas.length;
    if (outlierRatio >= MAX_OUTLIER_RATIO) {
      devLog(
        "DWRC-Match",
        `时间轴一致性校验失败(异常漂移行占比过高): 异常=${outlierCount}/${deltas.length} (${Math.round(outlierRatio * 100)}%) 中位=${refMedian}ms，放弃偷取`,
      );
      return { valid: false, offset: 0, reason: "excessive_outliers" };
    }
  }

  // 计算最终全局偏移：优先采用连续跟唱行中位数，次选全部非首行中位数，最后回退锚点行
  let offset = fallbackOffset;
  let poolLabel = "anchor";
  let poolSize = 1;
  if (continuousPairs.length >= 2) {
    offset = computeMedian(continuousPairs.map((p) => p.delta));
    poolLabel = "continuous";
    poolSize = continuousPairs.length;
  } else if (nonFirstPairs.length >= 1) {
    offset = computeMedian(nonFirstPairs.map((p) => p.delta));
    poolLabel = "non-first";
    poolSize = nonFirstPairs.length;
  }

  const mergedCount = pairs.filter((p) => p.isMerged).length;
  devLog(
    "DWRC-Match",
    `全曲时间轴校验通过: 配对=${pairs.length}(含跨行合并=${mergedCount}) 采样池=${poolLabel}(${poolSize}行) 全局中位偏移=${offset}ms (首锚点偏移=${fallbackOffset}ms)`,
  );
  return { valid: true, offset };
};

const stripTimeTags = (line: string): string =>
  line
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\(\d+(?:,\d+)*\)/g, "")
    .replace(/<-?\d[\d:.,\s-]*>/g, "")
    .replace(/\{[^}]*\}/g, "");

const colonPrefixRegex = /^(?:.*?(?:(?<!\d):|:(?!\d)|：))+/;

const standaloneVoiceCueRegex =
  /^[（(\[{【《「〖『]?\s*(?:男|女|合|[男女合]声|[男女合]唱|全员|众人|群星|独白|对白|旁白|念白|合奏)\s*[:：]?\s*[）)\]}】》」〗』]?\s*[:：]?$/i;

const inlineBracketVoiceCueRegex =
  /^[（(\[{【]\s*(?:男|女|合|[男女合]声|[男女合]唱|全员|众人|群星|独白|对白|旁白|念白|合奏)\s*[）)\]}】]\s*/i;

const normalizeLyricLine = (line: string): { normalized: string; hasStrippedPrefix: boolean } => {
  const withoutTags = stripTimeTags(line).trim();
  if (
    !withoutTags ||
    standaloneVoiceCueRegex.test(withoutTags) ||
    isInterludeMarkerText(withoutTags)
  ) {
    return { normalized: "", hasStrippedPrefix: true };
  }
  const hasColonPrefix = colonPrefixRegex.test(withoutTags);
  const hasBracketPrefix = !hasColonPrefix && inlineBracketVoiceCueRegex.test(withoutTags);
  const hasStrippedPrefix = hasColonPrefix || hasBracketPrefix;
  const stripped = (
    hasColonPrefix
      ? withoutTags.replace(colonPrefixRegex, "")
      : hasBracketPrefix
        ? withoutTags.replace(inlineBracketVoiceCueRegex, "")
        : withoutTags
  )
    .normalize("NFKC")
    .toLowerCase();
  return {
    normalized: stripped.replace(punctuationAndSpace, ""),
    hasStrippedPrefix,
  };
};

const parseStartTimeMs = (line: string): number | null => {
  const lrcMatch = line.match(/\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/);
  if (lrcMatch) {
    const minutes = Number(lrcMatch[1]);
    const seconds = Number(lrcMatch[2]);
    const fraction = lrcMatch[3] ? Number(lrcMatch[3]) : 0;
    const fractionMs = lrcMatch[3] && lrcMatch[3].length === 3 ? fraction : fraction * 10;
    return minutes * 60000 + seconds * 1000 + fractionMs;
  }
  const bracketMatch = line.match(/\[(\d+),\s*(\d+)\]/);
  if (bracketMatch) {
    return Number(bracketMatch[1]);
  }
  const singleNumMatch = line.match(/\[(\d+)\]/);
  if (singleNumMatch) {
    return Number(singleNumMatch[1]);
  }
  const parenMatch = line.match(/\((\d+)(?:,\d+)*\)/);
  if (parenMatch) {
    return Number(parenMatch[1]);
  }
  return null;
};

const buildEntries = (cleanedText: string): LyricEntry[] => {
  const lines = cleanedText.split(/\r?\n/);
  const entries: LyricEntry[] = [];
  lines.forEach((line, index) => {
    const { normalized, hasStrippedPrefix } = normalizeLyricLine(line);
    if (!normalized) return;
    entries.push({
      index,
      normalized,
      original: line,
      startMs: parseStartTimeMs(line),
      hasStrippedPrefix,
    });
  });
  return entries;
};

const findCleanStartIndex = (originalLines: string[], cleanedLines: string[]): number => {
  if (!cleanedLines.length) return 0;
  const first = cleanedLines[0];
  for (let i = 0; i < originalLines.length; i++) {
    if (originalLines[i] === first) {
      return i;
    }
  }
  return 0;
};

const formatLrcTimestamp = (ms: number): string => {
  const clamped = Math.max(0, Math.round(ms));
  const centi = Math.round(clamped / 10);
  const minutes = Math.floor(centi / 6000);
  const seconds = Math.floor((centi % 6000) / 100);
  const centiseconds = centi % 100;
  return `[${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}.${centiseconds
    .toString()
    .padStart(2, "0")}]`;
};

const adjustLineWithOffset = (line: string, offset: number): string | null => {
  if (offset === 0) return line;

  let updated = line;
  updated = updated.replace(
    /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g,
    (_match, mm, ss, ff = "0") => {
      const minutes = Number(mm);
      const seconds = Number(ss);
      const fraction = ff ? Number(ff) : 0;
      const fractionMs = ff && ff.length === 3 ? fraction : fraction * 10;
      const newMs = Math.max(0, minutes * 60_000 + seconds * 1_000 + fractionMs + offset);
      return formatLrcTimestamp(newMs);
    },
  );
  updated = updated.replace(/\[(\d+),\s*(\d+)\]/g, (_match, startStr, duration) => {
    const newStart = Math.max(0, Number(startStr) + offset);
    return `[${newStart},${duration}]`;
  });
  updated = updated.replace(/\[(\d+)\]/g, (_match, startStr) => {
    const newStart = Math.max(0, Number(startStr) + offset);
    return `[${newStart}]`;
  });
  updated = updated.replace(/\((\d+(?:,\d+)*)\)/g, (_match, body) => {
    const parts = body.split(",");
    const newStart = Math.max(0, Number(parts[0]) + offset);
    parts[0] = String(newStart);
    return `(${parts.join(",")})`;
  });
  return updated;
};

const anchoredMatch = (
  sourceEntries: LyricEntry[],
  pilferEntries: LyricEntry[],
): MatchResult | null => {
  if (!sourceEntries.length || !pilferEntries.length) return null;

  const maxSourceStartOffset = Math.min(5, sourceEntries.length);
  const maxPilferStartOffset = Math.min(5, pilferEntries.length);

  for (let s = 0; s < maxSourceStartOffset; s++) {
    const minRequiredUnits = sourceEntries.length >= 2 && s > 0 ? 2 : 1;

    for (let p = 0; p < maxPilferStartOffset; p++) {
      let matched = true;
      let currentSourceIdx = s;
      let currentPilferIdx = p;
      const matches: AnchorUnitMatch[] = [];

      for (let j = 0; j < ANCHOR_TARGET_UNITS; j++) {
        if (currentSourceIdx >= sourceEntries.length) {
          if (matches.length < minRequiredUnits) {
            matched = false;
          }
          break;
        }
        if (currentPilferIdx >= pilferEntries.length) {
          matched = false;
          break;
        }

        const unitMatch = matchAnchorUnit(
          sourceEntries,
          pilferEntries,
          currentSourceIdx,
          currentPilferIdx,
          j > 0,
        );
        if (!unitMatch) {
          matched = false;
          break;
        }

        matches.push(unitMatch);
        currentSourceIdx = unitMatch.sourceIdx + unitMatch.sourceCount;
        currentPilferIdx = unitMatch.pilferIdx + unitMatch.pilferCount;
      }

      if (matched && matches.length > 0) {
        devLog(
          "DWRC-Match",
          `在 p=${p} s=${s} 成功建立匹配。目标行: `,
          matches
            .map((m) =>
              sourceEntries
                .slice(m.sourceIdx, m.sourceIdx + m.sourceCount)
                .map((e) => e.normalized)
                .join("+"),
            )
            .join(" | "),
        );
        const isCleanForCalibration = (sEntry: LyricEntry, pEntry: LyricEntry): boolean => {
          if (sEntry.hasStrippedPrefix || pEntry.hasStrippedPrefix) {
            return false;
          }
          const sClean = stripTimeTags(sEntry.original).trim();
          const pClean = stripTimeTags(pEntry.original).trim();
          return !/[:：【】\[\]]/.test(sClean) && !/[:：【】\[\]]/.test(pClean);
        };

        for (const m of matches) {
          if (isCleanForCalibration(sourceEntries[m.sourceIdx], pilferEntries[m.pilferIdx])) {
            return { sourceIdx: m.sourceIdx, pilferIdx: m.pilferIdx };
          }
        }

        let nextS = currentSourceIdx;
        let nextP = currentPilferIdx;
        while (nextS < sourceEntries.length && nextP < pilferEntries.length) {
          const nextUnit = matchDirectAnchorUnit(sourceEntries, pilferEntries, nextS, nextP);
          if (!nextUnit) {
            break;
          }
          if (
            isCleanForCalibration(
              sourceEntries[nextUnit.sourceIdx],
              pilferEntries[nextUnit.pilferIdx],
            )
          ) {
            return { sourceIdx: nextUnit.sourceIdx, pilferIdx: nextUnit.pilferIdx };
          }
          nextS = nextUnit.sourceIdx + nextUnit.sourceCount;
          nextP = nextUnit.pilferIdx + nextUnit.pilferCount;
        }

        return { sourceIdx: matches[0].sourceIdx, pilferIdx: matches[0].pilferIdx };
      }
    }
  }

  devLog(
    "DWRC-Match",
    `未能在允许的最大偏移 ${maxSourceStartOffset}(源)/${maxPilferStartOffset}(偷) 内找到匹配项`,
  );
  return null;
};

export const isLrcContentEmpty = (lrcText?: string | null): boolean => {
  if (!lrcText || !lrcText.trim()) return true;
  const stripped = lrcText.replace(/\[[^\]]*\]/g, "").trim();
  if (
    !stripped ||
    /Not avail[ia]ble|暂无歌词|纯音乐[，,\s\-_*•]*(?:请欣赏|无歌词)?|此歌曲为(?:没有填词的)?纯音乐|没有填词|无歌词/i.test(
      stripped,
    )
  ) {
    return true;
  }
  const timeRegex = /\[\d{1,2}:\d{1,2}(?:[.:]\d{1,3})?\]|\[\d+,\s*\d+\]/;
  const lines = lrcText.split(/\r?\n/);
  for (const line of lines) {
    if (timeRegex.test(line)) {
      const textOnly = stripTimeTags(line).trim();
      if (
        textOnly &&
        !standaloneVoiceCueRegex.test(textOnly) &&
        !isInterludeMarkerText(textOnly) &&
        !/^.+?[:：][）)\]}】\s]*$/.test(textOnly) &&
        !/^(作[词曲]|编曲|监制|歌手|制作人|录音|混音|和声|合声|OP|SP|UP|发行|出品|统筹|企划|推广|封面)[:：]/.test(
          textOnly,
        ) &&
        !/^(纯音乐[，,\s\-_*•]*(?:请欣赏|无歌词)?|此歌曲为(?:没有填词的)?纯音乐|暂无歌词)$/.test(
          textOnly,
        )
      ) {
        return false;
      }
    }
  }
  return true;
};

export async function alignPilferedLyricsWithMeta(
  pilferLyric: string,
  originalLineLyric?: string,
  songMeta?: SongMeta,
): Promise<PilferAlignResult | null> {
  if (!pilferLyric || typeof pilferLyric !== "string") {
    return null;
  }
  if (isLrcContentEmpty(pilferLyric)) {
    devLog("DWRC-Match", "偷取歌词为空或仅包含纯音乐/占位符，放弃偷取");
    return null;
  }
  if (isLrcContentEmpty(originalLineLyric)) {
    devLog("DWRC-Match", "源歌词为空或占位符状态，跳过对齐，直接使用偷取歌词");
    return { text: pilferLyric, offset: 0 };
  }
  const cleanedSource = await removeLyricMetadata(originalLineLyric!, true, songMeta);
  const cleanedPilfer = await removeLyricMetadata(pilferLyric, true, songMeta);
  if (!cleanedPilfer.trim()) {
    devLog("DWRC-Match", "偷取歌词剔除元数据后无有效词条，放弃偷取");
    return null;
  }
  if (!cleanedSource.trim()) {
    devLog("DWRC-Match", "源歌词剔除元数据后无有效词条而偷取歌词有效，直接采用偷取歌词");
    return { text: pilferLyric, offset: 0 };
  }
  const sourceEntries = buildEntries(cleanedSource);
  const pilferEntries = buildEntries(cleanedPilfer);
  devLog(
    "DWRC-Match",
    "源文件有效词条数:",
    sourceEntries.length,
    "替换文件有效词条数:",
    pilferEntries.length,
  );
  if (sourceEntries.length > 0)
    devLog("DWRC-Match", "剔除后的源文本第一句起始歌词:", sourceEntries[0].original);
  if (pilferEntries.length > 0)
    devLog("DWRC-Match", "剔除后的偷取文本第一句起始歌词:", pilferEntries[0].original);
  if (!pilferEntries.length) {
    devLog("DWRC-Match", "放弃匹配: 偷取歌词有效词条不足");
    return null;
  }
  if (!sourceEntries.length) {
    devLog("DWRC-Match", "源文件无有效词条，直接采用偷取歌词");
    return { text: pilferLyric, offset: 0 };
  }

  const matchResult = anchoredMatch(sourceEntries, pilferEntries);
  if (!matchResult) {
    devLog("DWRC-Match", "匹配失败, 返回 null");
    return null;
  }

  const timelineEval = evaluatePilferTimeline(sourceEntries, pilferEntries, matchResult);
  if (!timelineEval.valid) {
    return null;
  }

  let offset = timelineEval.offset;
  if (Math.abs(offset) < 1000) {
    devLog("DWRC-Match", "偏移量小于 1000ms, 忽略微小偏移");
    offset = 0;
  }
  const originalPilferLines = pilferLyric.split(/\r?\n/);
  const cleanedPilferLines = cleanedPilfer.split(/\r?\n/);
  const timeTagRegex = /^\[\d+/;
  let metadataPrefixCount = 0;
  for (let i = 0; i < originalPilferLines.length; i++) {
    const line = originalPilferLines[i].trim();
    if (!line) {
      metadataPrefixCount++;
      continue;
    }
    if (timeTagRegex.test(line)) {
      break;
    }
    metadataPrefixCount++;
  }
  const trimmedLines = originalPilferLines;
  if (offset === 0) {
    return { text: trimmedLines.join("\n"), offset: 0 };
  }
  const adjustedLines: string[] = [];
  let removedCount = 0;
  for (const line of trimmedLines) {
    const updated = adjustLineWithOffset(line, offset);
    if (updated !== null) {
      adjustedLines.push(updated);
    } else {
      removedCount++;
    }
  }
  return { text: adjustedLines.join("\n"), offset };
}

export async function alignPilferedLyrics(
  pilferLyric: string,
  originalLineLyric?: string,
  songMeta?: SongMeta,
): Promise<string | null> {
  const result = await alignPilferedLyricsWithMeta(pilferLyric, originalLineLyric, songMeta);
  return result ? result.text : null;
}
