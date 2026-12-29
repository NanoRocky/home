/**
 * 翻译歌词接口与解析工具模块
 * 负责获取独立翻译歌词（trlrc=only & dwrc=false）、时间轴解析、文本桥接校准与多源降级同步
 */

import { mainStore } from "@/store";
import i18n from "@/locales";
import { devLog } from "@/utils/debugLog";
import type {
  ExtractedMainLyricData,
  MainLyricAnchor,
  MainLyricSourcePayload,
  SongMeta,
  TranslationLrcLine,
} from "@/typings/player";
import { removeLyricMetadata, isInstrumentalLyric } from "@/utils/removeLyricMetadata";
import { isInterludeMarkerText } from "@/utils/lyricInterlude";
import {
  alignTranslationLrc,
  computeDirectTimestampMatchRatio,
  extractMainLyricData,
  getPlainLrcUrl,
  parseBridgeLrcLines,
  pruneRedundantTranslationBlanks,
  shiftTranslationLines,
} from "@/utils/alignTranslationLrc";

export type { TranslationLrcLine };

type TrSourceType = "none" | "original" | "pilfer";

interface LoadedTranslationResult {
  lines: TranslationLrcLine[];
  source: TrSourceType;
}

const logTrAlign = (key: string, params?: Record<string, any>, store = mainStore()) => {
  if (import.meta.env.DEV && store.setV && store.devDebugLog) {
    devLog("TR-Align", params ? i18n.global.t(key, params) : i18n.global.t(key));
  }
};

/**
 * 将原始歌词 URL 转换为独立翻译歌词 URL
 *
 * @param rawLrcUrl 原始歌词 URL
 * @returns 带有 dwrc=false&trlrc=only 参数的翻译歌词 URL
 */
export function getTranslationLrcUrl(rawLrcUrl: string): string {
  if (!rawLrcUrl) return "";
  try {
    const url = new URL(rawLrcUrl);
    if (url.searchParams.has("dwrc")) {
      url.searchParams.set("dwrc", "false");
    }
    // 添加 trlrc=only 参数，只获取纯翻译歌词
    url.searchParams.set("trlrc", "only");
    return url.toString();
  } catch {
    // 兜底正则替换
    let targetUrl = rawLrcUrl;
    if (/([?&])dwrc=[^&]*/.test(targetUrl)) {
      targetUrl = targetUrl.replace(/([?&])dwrc=[^&]*/, "$1dwrc=false");
    }
    targetUrl = targetUrl.replace(/([?&])trlrc=[^&]*/g, "");
    const sep = targetUrl.includes("?") ? "&" : "?";
    return `${targetUrl}${sep}trlrc=only`;
  }
}

/**
 * 请求接口获取翻译歌词原始文本 (LRC 格式)
 * @param rawLrcUrl 原始歌词 URL 或已转换的翻译歌词 URL
 * @returns 带 LRC 时间轴的翻译歌词文本
 */
export async function fetchTranslationLrc(rawLrcUrl: string): Promise<string> {
  if (!rawLrcUrl) return "";
  const targetUrl = rawLrcUrl.includes("trlrc=only") ? rawLrcUrl : getTranslationLrcUrl(rawLrcUrl);

  try {
    const res = await fetch(targetUrl);
    if (!res.ok) {
      return "";
    }
    const text = await res.text();
    return text.trim();
  } catch (error) {
    console.error(i18n.global.t("console.player.fetchTranslationLrcFailed"), error);
    return "";
  }
}

/**
 * 按需拉取同源普通逐行 LRC 文本（作为翻译时间轴文本桥接的参考源）
 */
async function fetchBridgeLrcText(sourceLrcUrl: string): Promise<string> {
  if (!sourceLrcUrl) return "";
  const plainUrl = getPlainLrcUrl(sourceLrcUrl);
  if (!plainUrl) return "";

  try {
    const res = await fetch(plainUrl);
    if (!res.ok && res.status !== 304) {
      return "";
    }
    return (await res.text()).trim();
  } catch (error) {
    console.warn(i18n.global.t("console.trAlign.fetchBridgeFailed"), error);
    return "";
  }
}

/**
 * 解析带时间轴的翻译歌词文本为结构化列表
 * 示例：[00:12.34]第一句翻译 -> { time: 12340, text: "第一句翻译" }
 *
 * @param lrcText 翻译歌词纯文本
 * @returns 按时间升序排序的翻译歌词数组
 */
export function parseTranslationLrc(lrcText: string): TranslationLrcLine[] {
  if (!lrcText || typeof lrcText !== "string") return [];
  const lines = lrcText.split("\n");
  const result: TranslationLrcLine[] = [];
  const timeRegex = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  let hasValidText = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // 过滤元数据标签如 [ti:], [ar:], [al:], [by:] 等
    if (/^\[[a-z]+:[^\]]*\]$/i.test(trimmed)) continue;

    let match: RegExpExecArray | null;
    const times: number[] = [];
    timeRegex.lastIndex = 0;
    while ((match = timeRegex.exec(trimmed)) !== null) {
      const minutes = parseInt(match[1], 10);
      const seconds = parseInt(match[2], 10);
      let ms = 0;
      if (match[3]) {
        ms = parseInt(match[3].padEnd(3, "0").slice(0, 3), 10);
      }
      times.push(minutes * 60 * 1000 + seconds * 1000 + ms);
    }

    if (times.length === 0) continue;

    const pureText = trimmed.replace(timeRegex, "").trim();

    // 过滤带时间戳包裹的 LRC 元数据标签，如 [00:00.56][by:谐星七十六号]、[00:00.00][ti:xxx]
    if (
      /^(?:\[(?:ti|ar|al|by|offset|ch|re|ve|au|la|length|hash|sign|total|qq|id):[^\]]*\]\s*)+$/i.test(
        pureText,
      )
    ) {
      continue;
    }

    // 剔除翻译歌词中常见的 "//" 无翻译占位符及纯音乐/无歌词占位符
    const strippedSlash = pureText.replace(/^\s*\/+\s*/, "").replace(/\s*\/+\s*$/, "");
    const isPlaceholder =
      !strippedSlash ||
      /^\s*\/+\s*$/.test(pureText) ||
      isInstrumentalLyric(strippedSlash) ||
      isInstrumentalLyric(pureText) ||
      isInterludeMarkerText(pureText);

    const cleanText = isPlaceholder ? "" : pureText;
    const emptyKind: "blank" | "placeholder" | undefined = cleanText
      ? undefined
      : pureText === ""
        ? "blank"
        : "placeholder";

    if (cleanText) {
      hasValidText = true;
    }
    for (const t of times) {
      result.push(
        emptyKind ? { time: t, text: cleanText, emptyKind } : { time: t, text: cleanText },
      );
    }
  }

  // 若整首歌均无实质翻译歌词内容（如纯空时间戳或全部为 // 占位符），则视作无翻译歌词
  if (!hasValidText) {
    return [];
  }

  return result.sort((a, b) => a.time - b.time);
}

/**
 * 处理翻译歌词文本：根据开关执行元数据剔除，并解析结构化时间轴
 * @param rawText 原始翻译歌词文本
 * @param songMeta 歌曲标题与歌手信息
 * @param store mainStore 实例
 * @returns 解析并过滤后的翻译歌词数组
 */
export async function processTranslationLrc(
  rawText: string,
  songMeta?: SongMeta,
  store = mainStore(),
): Promise<TranslationLrcLine[]> {
  if (!rawText || typeof rawText !== "string") return [];
  let processedText = rawText;
  if (store.playerRMMetadata) {
    const meta = songMeta ||
      currentSongMeta || {
        title: store.playerTitle || store.getPlayerData?.name,
        artist: store.playerArtist || store.getPlayerData?.artist,
      };
    // 翻译歌词剥除元数据后若全空（例如仅有"以下歌词翻译由文曲大模型提供"+满屏"//"），
    // 传入 isPilfering=true 直接返回空串，避免生成"纯音乐，请欣赏"等假翻译占位行
    processedText = await removeLyricMetadata(processedText, true, meta);
  }
  return parseTranslationLrc(processedText);
}

/**
 * 内部获取翻译歌词并返回其实际来源（偷取源 / 本源 / 无）
 */
async function loadTranslationLyricsWithSource(
  originalLrcUrl?: string | null,
  pilferLrcUrl?: string | null,
  songMeta?: SongMeta,
  store = mainStore(),
): Promise<LoadedTranslationResult> {
  const meta = songMeta || currentSongMeta;

  if (pilferLrcUrl) {
    try {
      if (rawPilferTrLrc === null) {
        rawPilferTrLrc = await fetchTranslationLrc(pilferLrcUrl);
      }
      if (rawPilferTrLrc) {
        const parsedPilfer = await processTranslationLrc(rawPilferTrLrc, meta, store);
        if (parsedPilfer.length > 0) {
          const shifted = currentPilferOffsetMs
            ? shiftTranslationLines(parsedPilfer, currentPilferOffsetMs)
            : parsedPilfer;
          return { lines: shifted, source: "pilfer" };
        }
      }
    } catch (e) {
      console.warn(i18n.global.t("console.player.pilferTranslationFailedFallback"), e);
    }
  }

  if (originalLrcUrl) {
    try {
      if (rawOriginalTrLrc === null) {
        rawOriginalTrLrc = await fetchTranslationLrc(originalLrcUrl);
      }
      if (rawOriginalTrLrc) {
        const parsedOriginal = await processTranslationLrc(rawOriginalTrLrc, meta, store);
        if (parsedOriginal.length > 0) {
          return { lines: parsedOriginal, source: "original" };
        }
      }
    } catch (e) {
      console.warn(i18n.global.t("console.player.fetchOriginalTranslationFailed"), e);
    }
  }

  return { lines: [], source: "none" };
}

/**
 * 获取翻译歌词（支持优先从“偷取源”获取，失败时回退到“本源”；AMLL 等其他源直接回本源）
 * @param originalLrcUrl 本源歌词 URL
 * @param pilferLrcUrl 偷取源歌词 URL（若歌词是从隔壁偷的）
 * @param songMeta 歌曲标题与歌手信息（用于元数据匹配）
 * @param store mainStore 实例
 * @returns 解析好的翻译歌词行数组
 */
export async function loadTranslationLyrics(
  originalLrcUrl?: string | null,
  pilferLrcUrl?: string | null,
  songMeta?: SongMeta,
  store = mainStore(),
): Promise<TranslationLrcLine[]> {
  const { lines } = await loadTranslationLyricsWithSource(
    originalLrcUrl,
    pilferLrcUrl,
    songMeta,
    store,
  );
  return lines;
}

let lastTrLinesRef: TranslationLrcLine[] | null = null;
let lastTrCursor = -1;

/**
 * 根据当前播放时间（秒），匹配当前行对应的翻译歌词
 * 采用基于上次索引的双向游标查找（兼容正常播放、倍速、倒放与拖拽跳转，均摊 O(1)）
 * @param lines 解析后的翻译歌词数组（已按时间升序排列）
 * @param currentTimeSec 当前播放时间 (秒)
 * @returns 当前时间点的翻译文本，未匹配到返回空字符串
 */
export function getTranslationLrcAtTime(
  lines: TranslationLrcLine[],
  currentTimeSec: number,
): string {
  if (!lines || lines.length === 0) return "";
  const currentMs = currentTimeSec * 1000;
  let c = lines === lastTrLinesRef ? lastTrCursor : -1;
  if (c >= lines.length) c = lines.length - 1;
  while (c >= 0 && lines[c].time > currentMs) {
    c--;
  }
  while (c + 1 < lines.length && lines[c + 1].time <= currentMs) {
    c++;
  }
  lastTrLinesRef = lines;
  lastTrCursor = c;
  return c >= 0 ? lines[c].text : "";
}

// 模块内部状态缓存
let baseTrLines: TranslationLrcLine[] = [];
let activeTrLines: TranslationLrcLine[] = [];
let activeTrSource: TrSourceType = "none";
let currentExpectedIndex = -1;
let currentOriginalUrl: string | null = null;
let currentPilferUrl: string | null = null;
let currentPilferOffsetMs = 0;
let currentSongMeta: SongMeta | undefined = undefined;
let rawOriginalTrLrc: string | null = null;
let rawPilferTrLrc: string | null = null;
let originalBridgeRawLrc: string | null = null;
let originalBridgeParsed: MainLyricAnchor[] | null = null;
let originalBridgeFetchAttempted = false;
let pilferBridgeRawLrc: string | null = null;
let pilferBridgeParsed: MainLyricAnchor[] | null = null;
let pilferBridgeFetchAttempted = false;
let activeMainData: ExtractedMainLyricData = { anchors: [], emptyTimes: [], isDwrc: false };
let activeMainIsOriginalLrc = false;
let trLoadToken = 0;
let mainAnchorToken = 0;
let alignRunToken = 0;

/**
 * 在开启“去除翻译歌词多余空行”开关时，对最终翻译列表执行零失误短停顿空行精简并立即同步展示
 */
function commitActiveLines(lines: TranslationLrcLine[], store = mainStore()) {
  if (store.playerTrLrcPruneBlank && lines.length > 0 && activeMainData.anchors.length > 0) {
    const { lines: pruned, removedCount } = pruneRedundantTranslationBlanks(lines, activeMainData);
    activeTrLines = pruned;
    if (removedCount > 0) {
      logTrAlign("console.trAlign.prunedBlanks", { count: removedCount }, store);
    }
  } else {
    activeTrLines = lines;
  }
  syncTranslationLrc(store.playerCurrentTime || 0, store);
}

/**
 * 解析并获取当前翻译来源对应的同源桥接 LRC 锚点（必要时按需拉取，全程防竞态）
 */
async function resolveBridgeAnchors(
  source: TrSourceType,
  expectedIdx: number,
  runToken: number,
): Promise<MainLyricAnchor[]> {
  if (source === "original") {
    if (originalBridgeParsed !== null) {
      return originalBridgeParsed;
    }
    if (originalBridgeRawLrc === null && !originalBridgeFetchAttempted && currentOriginalUrl) {
      originalBridgeFetchAttempted = true;
      const fetched = await fetchBridgeLrcText(currentOriginalUrl);
      if (runToken !== alignRunToken || currentExpectedIndex !== expectedIdx) return [];
      if (originalBridgeRawLrc === null) {
        originalBridgeRawLrc = fetched;
      }
    }
    if (!originalBridgeRawLrc) return [];
    const parsed = await parseBridgeLrcLines(originalBridgeRawLrc, 0, currentSongMeta);
    if (runToken !== alignRunToken || currentExpectedIndex !== expectedIdx) return [];
    originalBridgeParsed = parsed;
    return parsed;
  }

  if (source === "pilfer") {
    if (pilferBridgeParsed !== null) {
      return pilferBridgeParsed;
    }
    if (pilferBridgeRawLrc === null && !pilferBridgeFetchAttempted && currentPilferUrl) {
      pilferBridgeFetchAttempted = true;
      const fetched = await fetchBridgeLrcText(currentPilferUrl);
      if (runToken !== alignRunToken || currentExpectedIndex !== expectedIdx) return [];
      pilferBridgeRawLrc = fetched;
    }
    if (!pilferBridgeRawLrc) return [];
    const parsed = await parseBridgeLrcLines(
      pilferBridgeRawLrc,
      currentPilferOffsetMs,
      currentSongMeta,
    );
    if (runToken !== alignRunToken || currentExpectedIndex !== expectedIdx) return [];
    pilferBridgeParsed = parsed;
    return parsed;
  }

  return [];
}

/**
 * 从不可变的 baseTrLines 与当前正文锚点重新派生最终 activeTrLines（文本桥接对齐 -> 冗余空行精简）
 */
async function realignActiveTranslation(store = mainStore()) {
  const runToken = ++alignRunToken;
  const expectedIdx = currentExpectedIndex;

  if (!store.playerTrLrc || baseTrLines.length === 0) {
    activeTrLines = [];
    if (store.playerTrLrcText !== "") {
      store.playerTrLrcText = "";
    }
    return;
  }

  const anchors = activeMainData.anchors;
  // 先确保有可用的兜底展示，避免异步等待桥接 LRC 解析期间翻译闪空
  activeTrLines = baseTrLines;

  if (!store.playerTrLrcAlign || anchors.length === 0 || activeTrSource === "none") {
    commitActiveLines(baseTrLines, store);
    return;
  }

  // 当前正在展示本源普通逐行 LRC 且翻译亦来自本源，时间轴天然同源
  if (activeTrSource === "original" && activeMainIsOriginalLrc) {
    logTrAlign("console.trAlign.skipped", { reason: "same_source_lrc" }, store);
    commitActiveLines(baseTrLines, store);
    return;
  }

  // 若绝大多数翻译行已经精准落在正文锚点 ±25ms 内，直接免桥接跳过
  if (computeDirectTimestampMatchRatio(baseTrLines, anchors, 25) >= 0.92) {
    logTrAlign("console.trAlign.skipped", { reason: "already_aligned" }, store);
    commitActiveLines(baseTrLines, store);
    return;
  }

  // 偷取源（如 QQ 音乐）若尚未拉取桥接 LRC 且已有 >= 85% 行在 ±50ms 内命中，省去一次额外网络请求
  if (
    activeTrSource === "pilfer" &&
    pilferBridgeRawLrc === null &&
    computeDirectTimestampMatchRatio(baseTrLines, anchors, 50) >= 0.85
  ) {
    logTrAlign("console.trAlign.skipped", { reason: "pilfer_already_close" }, store);
    commitActiveLines(baseTrLines, store);
    return;
  }

  const bridgeAnchors = await resolveBridgeAnchors(activeTrSource, expectedIdx, runToken);
  if (runToken !== alignRunToken || currentExpectedIndex !== expectedIdx) return;

  if (bridgeAnchors.length === 0) {
    logTrAlign("console.trAlign.skipped", { reason: "no_bridge_lrc" }, store);
    commitActiveLines(baseTrLines, store);
    return;
  }

  const { lines, stats } = alignTranslationLrc(baseTrLines, anchors, bridgeAnchors);
  if (runToken !== alignRunToken || currentExpectedIndex !== expectedIdx) return;

  if (stats.aligned) {
    logTrAlign(
      "console.trAlign.completed",
      {
        bridged: stats.bridgedCount,
        total: stats.totalCount,
        matched: stats.matchedCount,
        adjusted: stats.adjustedCount,
        maxShift: stats.maxShiftMs,
        avgShift: stats.avgShiftMs,
        rolledBack: stats.rolledBackCount,
      },
      store,
    );
  } else if (stats.reason === "excessive_rollbacks") {
    logTrAlign(
      "console.trAlign.abortedRollback",
      {
        rolledBack: stats.rolledBackCount,
        matched: stats.matchedCount,
      },
      store,
    );
  } else {
    logTrAlign("console.trAlign.skipped", { reason: stats.reason }, store);
  }

  commitActiveLines(lines, store);
}

/**
 * 注册本源普通逐行 LRC 原始文本（由 Player.vue 复用已缓存的 _rawLrc，零额外请求）
 */
export function setOriginalBridgeLrc(
  rawLrc: string | null | undefined,
  expectedIndex: number,
  store = mainStore(),
) {
  if (expectedIndex !== -1 && currentExpectedIndex !== expectedIndex) return;
  if (!rawLrc || typeof rawLrc !== "string") return;
  if (originalBridgeRawLrc === rawLrc) return;

  originalBridgeRawLrc = rawLrc;
  originalBridgeParsed = null;

  if (store.playerTrLrc && store.playerTrLrcAlign && activeTrSource === "original") {
    realignActiveTranslation(store);
  }
}

/**
 * 当当前生效的正文歌词（逐字 / AMLL / 偷取 / 逐行回退）发生变化时调用，更新锚点并触发重对齐
 */
export async function updateMainLyricAnchors(
  source: MainLyricSourcePayload,
  expectedIndex: number,
  store = mainStore(),
  songMeta?: SongMeta,
) {
  if (expectedIndex !== -1 && currentExpectedIndex !== expectedIndex) return;
  const anchorToken = ++mainAnchorToken;
  if (songMeta) {
    currentSongMeta = songMeta;
  }

  const mainData = await extractMainLyricData(source, currentSongMeta, store.playerRMMetadata);
  if (
    anchorToken !== mainAnchorToken ||
    (expectedIndex !== -1 && currentExpectedIndex !== expectedIndex)
  ) {
    return;
  }

  activeMainData = mainData;
  activeMainIsOriginalLrc = source.kind === "line" && source.isOriginalLrc;

  if (store.playerTrLrc && baseTrLines.length > 0) {
    await realignActiveTranslation(store);
  }
}

/**
 * 切换翻译歌词时间轴对齐开关时立即生效（保持空行精简开关状态独立生效）
 */
export async function toggleTranslationLrcAlign(_enabled: boolean, store = mainStore()) {
  if (!store.playerTrLrc || baseTrLines.length === 0) return;
  await realignActiveTranslation(store);
}

/**
 * 切换翻译歌词多余空行精简开关时立即生效（保持时间轴对齐开关状态独立生效）
 */
export async function toggleTranslationLrcPruneBlank(_enabled: boolean, store = mainStore()) {
  if (!store.playerTrLrc || baseTrLines.length === 0) return;
  await realignActiveTranslation(store);
}

/**
 * 歌曲开始加载或切换时初始化翻译歌词
 * @param originalUrl 本源歌词 URL
 * @param expectedIndex 歌曲索引（防切歌竞态）
 * @param store mainStore 实例（可选，默认自动获取）
 * @param songMeta 歌曲标题与歌手信息（用于元数据匹配）
 * @param cachedOriginalRawLrc 可选，Player 已缓存的本源普通逐行 LRC 文本
 */
export async function initTranslationLrc(
  originalUrl: string,
  expectedIndex: number,
  store = mainStore(),
  songMeta?: SongMeta,
  cachedOriginalRawLrc?: string | null,
) {
  const token = ++trLoadToken;
  ++mainAnchorToken;
  ++alignRunToken;
  currentExpectedIndex = expectedIndex;
  currentOriginalUrl = originalUrl;
  currentPilferUrl = null;
  currentPilferOffsetMs = 0;
  currentSongMeta = songMeta;
  rawOriginalTrLrc = null;
  rawPilferTrLrc = null;
  originalBridgeRawLrc = cachedOriginalRawLrc || null;
  originalBridgeParsed = null;
  originalBridgeFetchAttempted = false;
  pilferBridgeRawLrc = null;
  pilferBridgeParsed = null;
  pilferBridgeFetchAttempted = false;
  activeMainData = { anchors: [], emptyTimes: [], isDwrc: false };
  activeMainIsOriginalLrc = false;
  baseTrLines = [];
  activeTrLines = [];
  activeTrSource = "none";

  if (!store.playerTrLrc) {
    store.playerTrLrcText = "";
    return;
  }

  store.playerTrLrcText = "";

  try {
    const { lines, source } = await loadTranslationLyricsWithSource(
      originalUrl,
      null,
      songMeta,
      store,
    );
    if (token !== trLoadToken || currentExpectedIndex !== expectedIndex) return;
    baseTrLines = lines;
    activeTrSource = source;
    if (lines.length === 0) {
      activeTrLines = [];
      store.playerTrLrcText = "";
    } else {
      await realignActiveTranslation(store);
    }
  } catch (err) {
    if (token === trLoadToken && currentExpectedIndex === expectedIndex) {
      baseTrLines = [];
      activeTrLines = [];
      activeTrSource = "none";
      store.playerTrLrcText = "";
    }
  }
}

/**
 * 当偷歌词成功时调用：优先以偷取的 URL 尝试获取翻译，拿不到则保留本源
 * @param pilferUrl 偷取源的歌词 URL
 * @param expectedIndex 歌曲索引（防切歌竞态）
 * @param store mainStore 实例（可选，默认自动获取）
 * @param songMeta 歌曲标题与歌手信息（用于元数据匹配）
 * @param pilferOffsetMs 偷歌词与本源音轨之间的全局时间偏移（毫秒）
 */
export async function onPilferSuccess(
  pilferUrl: string,
  expectedIndex: number,
  store = mainStore(),
  songMeta?: SongMeta,
  pilferOffsetMs = 0,
) {
  if (currentExpectedIndex !== expectedIndex) return;
  const token = ++trLoadToken;
  currentPilferUrl = pilferUrl;
  currentPilferOffsetMs = pilferOffsetMs;
  rawPilferTrLrc = null;
  pilferBridgeRawLrc = null;
  pilferBridgeParsed = null;
  pilferBridgeFetchAttempted = false;
  if (songMeta) {
    currentSongMeta = songMeta;
  }

  if (!store.playerTrLrc) return;

  try {
    const { lines, source } = await loadTranslationLyricsWithSource(
      currentOriginalUrl,
      pilferUrl,
      currentSongMeta,
      store,
    );
    if (token !== trLoadToken || currentExpectedIndex !== expectedIndex) return;
    if (lines.length > 0) {
      baseTrLines = lines;
      activeTrSource = source;
      await realignActiveTranslation(store);
    }
  } catch (err) {
    console.warn(i18n.global.t("console.player.updatePilferTranslationFailed"), err);
  }
}

/**
 * 当丢弃偷取歌词时调用：清除偷取源，切换回本源翻译歌词
 * @param expectedIndex 歌曲索引（防切歌竞态，可选，默认当前索引）
 * @param store mainStore 实例（可选，默认自动获取）
 * @param songMeta 歌曲标题与歌手信息（用于元数据匹配）
 */
export async function onPilferDiscard(
  expectedIndex = currentExpectedIndex,
  store = mainStore(),
  songMeta?: SongMeta,
) {
  if (expectedIndex !== -1 && currentExpectedIndex !== expectedIndex) return;
  const token = ++trLoadToken;
  currentPilferUrl = null;
  currentPilferOffsetMs = 0;
  rawPilferTrLrc = null;
  pilferBridgeRawLrc = null;
  pilferBridgeParsed = null;
  pilferBridgeFetchAttempted = false;
  if (songMeta) {
    currentSongMeta = songMeta;
  }

  if (!store.playerTrLrc) {
    baseTrLines = [];
    activeTrLines = [];
    activeTrSource = "none";
    store.playerTrLrcText = "";
    return;
  }

  try {
    const { lines, source } = await loadTranslationLyricsWithSource(
      currentOriginalUrl,
      null,
      currentSongMeta,
      store,
    );
    if (token !== trLoadToken || (expectedIndex !== -1 && currentExpectedIndex !== expectedIndex)) {
      return;
    }
    baseTrLines = lines;
    activeTrSource = source;
    if (lines.length === 0) {
      activeTrLines = [];
      store.playerTrLrcText = "";
    } else {
      await realignActiveTranslation(store);
    }
  } catch (err) {
    if (token === trLoadToken && (expectedIndex === -1 || currentExpectedIndex === expectedIndex)) {
      baseTrLines = [];
      activeTrLines = [];
      activeTrSource = "none";
      store.playerTrLrcText = "";
    }
  }
}

/**
 * 切换翻译歌词开关时调用：保留当前曲目的本源与偷取源 URL 记录
 */
export async function toggleTranslationLrc(
  enabled: boolean,
  fallbackOriginalUrl?: string | null,
  expectedIndex = currentExpectedIndex,
  store = mainStore(),
  songMeta?: SongMeta,
) {
  const token = ++trLoadToken;
  if (!enabled) {
    ++alignRunToken;
    baseTrLines = [];
    activeTrLines = [];
    activeTrSource = "none";
    store.playerTrLrcText = "";
    return;
  }

  if (expectedIndex !== -1 && currentExpectedIndex === -1) {
    currentExpectedIndex = expectedIndex;
  }
  const origUrl = currentOriginalUrl || fallbackOriginalUrl || null;
  if (origUrl && !currentOriginalUrl) {
    currentOriginalUrl = origUrl;
  }
  if (songMeta) {
    currentSongMeta = songMeta;
  }

  try {
    const { lines, source } = await loadTranslationLyricsWithSource(
      origUrl,
      currentPilferUrl,
      currentSongMeta,
      store,
    );
    if (token !== trLoadToken) return;
    baseTrLines = lines;
    activeTrSource = source;
    if (lines.length === 0) {
      activeTrLines = [];
      store.playerTrLrcText = "";
    } else {
      await realignActiveTranslation(store);
    }
  } catch {
    if (token === trLoadToken) {
      baseTrLines = [];
      activeTrLines = [];
      activeTrSource = "none";
      store.playerTrLrcText = "";
    }
  }
}

/**
 * 当歌词元数据移除开关切换时调用：复用已缓存的翻译原始文本，重新执行过滤并同步
 */
export async function reprocessTranslationLrc(store = mainStore(), songMeta?: SongMeta) {
  if (!store.playerTrLrc) return;
  const token = ++trLoadToken;
  originalBridgeParsed = null;
  pilferBridgeParsed = null;
  if (songMeta) {
    currentSongMeta = songMeta;
  }

  try {
    const { lines, source } = await loadTranslationLyricsWithSource(
      currentOriginalUrl,
      currentPilferUrl,
      currentSongMeta,
      store,
    );
    if (token !== trLoadToken) return;
    baseTrLines = lines;
    activeTrSource = source;
    if (lines.length === 0) {
      activeTrLines = [];
      store.playerTrLrcText = "";
    } else {
      await realignActiveTranslation(store);
    }
  } catch {
    if (token === trLoadToken) {
      baseTrLines = [];
      activeTrLines = [];
      activeTrSource = "none";
      store.playerTrLrcText = "";
    }
  }
}

/**
 * 根据播放秒数同步当前歌词到 store
 * @param currentTimeSec 当前播放秒数
 * @param store mainStore 实例（可选，默认自动获取）
 */
export function syncTranslationLrc(currentTimeSec: number, store = mainStore()) {
  if (!store.playerTrLrc) {
    if (store.playerTrLrcText) store.playerTrLrcText = "";
    return;
  }
  if (!activeTrLines || activeTrLines.length === 0) {
    if (store.playerTrLrcText !== "") store.playerTrLrcText = "";
    return;
  }
  const text = getTranslationLrcAtTime(activeTrLines, currentTimeSec);
  if (store.playerTrLrcText !== text) {
    store.playerTrLrcText = text;
  }
}

/**
 * 清理当前翻译歌词状态
 */
export function clearTranslationLrc(store = mainStore()) {
  ++trLoadToken;
  ++mainAnchorToken;
  ++alignRunToken;
  baseTrLines = [];
  activeTrLines = [];
  activeTrSource = "none";
  currentOriginalUrl = null;
  currentPilferUrl = null;
  currentPilferOffsetMs = 0;
  currentSongMeta = undefined;
  rawOriginalTrLrc = null;
  rawPilferTrLrc = null;
  originalBridgeRawLrc = null;
  originalBridgeParsed = null;
  originalBridgeFetchAttempted = false;
  pilferBridgeRawLrc = null;
  pilferBridgeParsed = null;
  pilferBridgeFetchAttempted = false;
  activeMainData = { anchors: [], emptyTimes: [], isDwrc: false };
  activeMainIsOriginalLrc = false;
  currentExpectedIndex = -1;
  store.playerTrLrcText = "";
}
