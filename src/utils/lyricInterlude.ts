/**
 * 逐字歌词大间奏检测工具模块
 * 仅在逐字模式下、且严格位于两条有效正文歌词之间出现长间奏时触发毛线球过渡动画
 */

import {
  removeLyricMetadata,
  isInstrumentalLyric,
  getCompiledInterludeRulesSync,
} from "@/utils/removeLyricMetadata";
import type { DWRCItem, SongMeta } from "@/typings/player";

// 触发大间奏毛线球过渡动画的最小停顿时长（上行末字结束到下行起始，毫秒）
export const INTERLUDE_MIN_GAP_MS = 12000;
// 上行最后一个字完全结束后延迟多久再切换为毛线球（毫秒）
export const INTERLUDE_ENTER_DELAY_MS = 1200;
// 纯音乐提示显示多久后切换为毛线球过渡动画（毫秒）
export const INSTRUMENTAL_INTERLUDE_DELAY_MS = 12000;
// 逐行歌词显式间奏标记（如 [01:47.20]-MUSIC-）触发毛线球的最小有效窗口时长（毫秒，防止重复时间戳误闪）
export const LINE_INTERLUDE_MIN_DURATION_MS = 2000;

export interface LineInterludeWindow {
  startMs: number;
  endMs: number;
}

/**
 * 判断纯文本歌词行是否为显式间奏占位标记（规则由 metadata_Keywords.json 的 interlude_rules 独立维护）
 */
export function isInterludeMarkerText(text?: string | null): boolean {
  if (!text) return false;
  const trimmed = text
    .replace(/&nbsp;|\u00A0/g, " ")
    .trim()
    .normalize("NFKC");
  if (!trimmed) return false;
  const rules = getCompiledInterludeRulesSync();
  for (let i = 0; i < rules.length; i++) {
    if (rules[i].test(trimmed)) return true;
  }
  return false;
}

/**
 * 过滤逐行歌词中的显式间奏标记行（如 [01:47.20]-MUSIC-），
 * 并将其起止时间提取为逐行模式专用的毛线球动画时间窗口
 */
export function extractLineInterludeWindows(rawLyrics: [number, string][]): {
  lyrics: [number, string][];
  windows: LineInterludeWindow[];
} {
  if (!rawLyrics || rawLyrics.length === 0) {
    return { lyrics: [], windows: [] };
  }

  const lyrics: [number, string][] = [];
  const windows: LineInterludeWindow[] = [];
  let hasRealLineBefore = false;

  for (let i = 0; i < rawLyrics.length; i++) {
    const tuple = rawLyrics[i];
    const timeSec = typeof tuple?.[0] === "number" && isFinite(tuple[0]) ? tuple[0] : 0;
    const text = typeof tuple?.[1] === "string" ? tuple[1] : "";

    if (isInterludeMarkerText(text)) {
      const startMs = Math.max(0, Math.round(timeSec * 1000));
      let nextRealStartMs: number | null = null;
      for (let k = i + 1; k < rawLyrics.length; k++) {
        const nextText = typeof rawLyrics[k]?.[1] === "string" ? rawLyrics[k][1].trim() : "";
        if (nextText && !isInterludeMarkerText(nextText)) {
          const nextSec = rawLyrics[k][0];
          if (typeof nextSec === "number" && isFinite(nextSec)) {
            nextRealStartMs = Math.max(startMs, Math.round(nextSec * 1000));
            break;
          }
        }
      }

      let endMs: number | null = null;
      if (nextRealStartMs !== null) {
        if (nextRealStartMs - startMs >= LINE_INTERLUDE_MIN_DURATION_MS) {
          endMs = nextRealStartMs;
        }
      } else if (hasRealLineBefore) {
        // 尾奏间奏标记：持续到曲目结束
        endMs = Number.POSITIVE_INFINITY;
      }

      if (endMs !== null) {
        const prevWin = windows[windows.length - 1];
        if (prevWin && startMs <= prevWin.endMs) {
          prevWin.endMs = Math.max(prevWin.endMs, endMs);
        } else {
          windows.push({ startMs, endMs });
        }
      }
      continue;
    }

    lyrics.push(tuple);
    if (text.trim()) {
      hasRealLineBefore = true;
    }
  }

  return { lyrics, windows };
}

/**
 * 判断逐行歌词当前切换时刻是否命中显式间奏标记窗口
 */
export function isLineInInterlude(
  windows: readonly LineInterludeWindow[] | undefined,
  lineSwitchNowMs: number,
): boolean {
  if (!windows || windows.length === 0) return false;
  for (let i = 0; i < windows.length; i++) {
    const win = windows[i];
    if (lineSwitchNowMs < win.startMs) return false;
    if (lineSwitchNowMs < win.endMs) return true;
  }
  return false;
}

/**
 * 若当前逐行歌词与下一句之间夹着显式间奏标记，用间奏起点收束本行滚动时长，
 * 避免长行在切入毛线球前尚未滚完
 */
export function getNextLineInterludeStartMs(
  windows: readonly LineInterludeWindow[] | undefined,
  lineStartMs: number,
  nextLineMs: number,
): number {
  if (!windows || windows.length === 0) return nextLineMs;
  for (let i = 0; i < windows.length; i++) {
    const s = windows[i].startMs;
    if (s > lineStartMs && s < nextLineMs) {
      return s;
    }
    if (s >= nextLineMs) break;
  }
  return nextLineMs;
}

// 【彩蛋总闸】是否允许全局歌词使用卡通赛博切换动画彩蛋
// 设为 false 时将彻底禁用该彩蛋（即使 Store 开关为 true 也不生效，且戳毛线球不会触发彩蛋）
export const ENABLE_CYBER_LYRIC_EASTER_EGG = true;
// 开启全局卡通赛博歌词切换彩蛋所需的连续戳毛线球次数
export const YARN_EASTER_EGG_ENABLE_POKE_COUNT = 5;
// 关闭全局卡通赛博歌词切换彩蛋所需的连续戳毛线球次数
export const YARN_EASTER_EGG_DISABLE_POKE_COUNT = 2;
// 连续戳毛线球计数的超时重置时长（毫秒）
export const YARN_EASTER_EGG_RESET_MS = 3000;
// 刚触发切换后的防误触冷却时长（毫秒），防止狂戳 5 下手快多点两下立刻又关掉
export const YARN_EASTER_EGG_COOLDOWN_MS = 600;

export type YarnPokeOutcome = "ignored" | "squish" | "hint" | "toggle";

/**
 * 判断全局卡通赛博歌词切换彩蛋当前是否生效
 * 必须同时满足代码总闸 ENABLE_CYBER_LYRIC_EASTER_EGG 与 Store 开关均为 true
 */
export function isGlobalCyberLyricTransitionEnabled(storeFlag: boolean): boolean {
  return ENABLE_CYBER_LYRIC_EASTER_EGG && Boolean(storeFlag);
}

/**
 * 创建毛线球彩蛋连戳状态追踪器
 */
export function createYarnPokeTracker() {
  let count = 0;
  let lastEnabledState: boolean | null = null;
  let cooldownUntil = 0;
  let resetTimer: ReturnType<typeof setTimeout> | null = null;

  const clearResetTimer = () => {
    if (resetTimer !== null) {
      clearTimeout(resetTimer);
      resetTimer = null;
    }
  };

  const poke = (isCurrentlyEnabled: boolean): YarnPokeOutcome => {
    if (!ENABLE_CYBER_LYRIC_EASTER_EGG) {
      return "ignored";
    }

    const now = Date.now();
    if (now < cooldownUntil) {
      return "squish";
    }

    if (lastEnabledState !== null && lastEnabledState !== isCurrentlyEnabled) {
      count = 0;
    }
    lastEnabledState = isCurrentlyEnabled;

    const targetCount = isCurrentlyEnabled
      ? YARN_EASTER_EGG_DISABLE_POKE_COUNT
      : YARN_EASTER_EGG_ENABLE_POKE_COUNT;

    clearResetTimer();
    count += 1;

    if (count >= targetCount) {
      count = 0;
      lastEnabledState = !isCurrentlyEnabled;
      cooldownUntil = now + YARN_EASTER_EGG_COOLDOWN_MS;
      return "toggle";
    }

    resetTimer = setTimeout(() => {
      count = 0;
      resetTimer = null;
    }, YARN_EASTER_EGG_RESET_MS);

    return !isCurrentlyEnabled && count >= 3 ? "hint" : "squish";
  };

  const dispose = () => {
    clearResetTimer();
    count = 0;
    lastEnabledState = null;
    cooldownUntil = 0;
  };

  return { poke, dispose };
}

export interface DwrcRealLineBounds {
  firstRealIdx: number;
  lastRealIdx: number;
}

/**
 * 提取逐字歌词行的纯文本
 */
function getDwrcLineText(line?: DWRCItem): string {
  if (!line || !Array.isArray(line[2])) return "";
  return line[2]
    .map((w) => (typeof w?.[1] === "string" ? w[1].replace(/&nbsp;|\u00A0/g, " ") : ""))
    .join("")
    .trim();
}

/**
 * 获取逐字歌词行最后一个字的精确结束时间（毫秒）
 */
export function getDwrcLineLastWordEndMs(line?: DWRCItem): number {
  if (!line || typeof line[0] !== "number") return 0;
  const startMs = Math.max(0, line[0]);
  const stack = line[2];
  if (Array.isArray(stack)) {
    for (let i = stack.length - 1; i >= 0; i--) {
      const pos = stack[i]?.[0];
      if (
        Array.isArray(pos) &&
        typeof pos[0] === "number" &&
        typeof pos[1] === "number" &&
        isFinite(pos[0]) &&
        isFinite(pos[1])
      ) {
        return Math.max(startMs, pos[0] + Math.max(0, pos[1]));
      }
    }
  }
  const lineDur = typeof line[1] === "number" && isFinite(line[1]) && line[1] > 0 ? line[1] : 0;
  return startMs + lineDur;
}

/**
 * 计算逐字歌词中有效正文行的起止下标区间（保证正文开始前和正文结束后绝不触发毛线球）
 */
export async function computeDwrcRealLineBounds(
  dwrc: DWRCItem[],
  songMeta?: SongMeta,
  alreadyMetadataRemoved = true,
): Promise<DwrcRealLineBounds> {
  const len = dwrc.length;
  if (len < 2) {
    return { firstRealIdx: -1, lastRealIdx: -1 };
  }

  const validIndices: number[] = [];
  for (let i = 0; i < len; i++) {
    const text = getDwrcLineText(dwrc[i]);
    if (text && !isInstrumentalLyric(text)) {
      validIndices.push(i);
    }
  }
  if (validIndices.length < 2) {
    return { firstRealIdx: -1, lastRealIdx: -1 };
  }

  if (alreadyMetadataRemoved) {
    return {
      firstRealIdx: validIndices[0],
      lastRealIdx: validIndices[validIndices.length - 1],
    };
  }

  // 若用户关闭了元数据移除，仍在内部静默排除头尾元数据行，防止片头/片尾元数据与正文间隔触发毛线球
  const synthetic = validIndices
    .map((idx) => `[${idx},0]${getDwrcLineText(dwrc[idx]).replace(/\r?\n/g, " ")}`)
    .join("\n");
  const cleaned = await removeLyricMetadata(synthetic, true, songMeta, true);
  if (!cleaned.trim()) {
    return { firstRealIdx: -1, lastRealIdx: -1 };
  }

  let firstRealIdx = -1;
  let lastRealIdx = -1;
  for (const line of cleaned.split(/\r?\n/)) {
    const m = line.match(/^\[(\d+),0\]/);
    if (!m) continue;
    const idx = parseInt(m[1], 10);
    if (firstRealIdx === -1) firstRealIdx = idx;
    lastRealIdx = idx;
  }

  if (firstRealIdx === -1 || lastRealIdx <= firstRealIdx) {
    return { firstRealIdx: -1, lastRealIdx: -1 };
  }
  return { firstRealIdx, lastRealIdx };
}

/**
 * 判断当前播放时刻是否处于应展示毛线球过渡动画的大间奏窗口内
 *
 * 退出边界与 Player.vue 的 lineSwitchNow 对齐，保证退场时直接切入下一句正文而不回闪旧歌词
 */
export function isDwrcInInterlude(
  dwrc: DWRCItem[],
  foundIndex: number,
  nowMs: number,
  lineSwitchNowMs: number,
  bounds: DwrcRealLineBounds,
): boolean {
  if (
    dwrc.length < 2 ||
    bounds.firstRealIdx < 0 ||
    foundIndex < bounds.firstRealIdx ||
    foundIndex >= bounds.lastRealIdx ||
    foundIndex + 1 >= dwrc.length
  ) {
    return false;
  }

  const curLine = dwrc[foundIndex];
  const nextLine = dwrc[foundIndex + 1];
  if (!curLine || !nextLine || typeof nextLine[0] !== "number") {
    return false;
  }

  const curEndMs = getDwrcLineLastWordEndMs(curLine);
  const nextStartMs = nextLine[0];
  const gapMs = nextStartMs - curEndMs;

  if (gapMs < INTERLUDE_MIN_GAP_MS) {
    return false;
  }

  return nowMs >= curEndMs + INTERLUDE_ENTER_DELAY_MS && lineSwitchNowMs < nextStartMs;
}

/**
 * 判断纯音乐提示是否已展示满 12 秒，应切换为毛线球过渡动画
 */
export function isInstrumentalInInterlude(
  text: string | null | undefined,
  lineStartMs: number,
  nowMs: number,
  localizedInstrumentalText?: string,
): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  const isInst =
    isInstrumentalLyric(trimmed) ||
    Boolean(localizedInstrumentalText && trimmed === localizedInstrumentalText.trim());
  if (!isInst) return false;
  return nowMs >= Math.max(0, lineStartMs) + INSTRUMENTAL_INTERLUDE_DELAY_MS;
}

/**
 * 判断单行逐字纯音乐兜底（如 removeLyricMetadata 生成的纯音乐行）是否已满 12 秒
 */
export function isDwrcInstrumentalInInterlude(
  dwrc: DWRCItem[],
  foundIndex: number,
  nowMs: number,
  localizedInstrumentalText?: string,
): boolean {
  if (dwrc.length !== 1 || foundIndex !== 0) return false;
  const line = dwrc[0];
  const text = getDwrcLineText(line);
  return isInstrumentalInInterlude(text, line[0] ?? 0, nowMs, localizedInstrumentalText);
}
