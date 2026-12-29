import type { APlayer as APlayerType } from "@worstone/vue-aplayer";

export interface PlaylistItem {
  name: string;
  artist: string;
  album?: string;
  url: string;
  rawUrl?: string;
  _signedUrl?: string;
  _signTime?: number;
  _signingPromise?: Promise<string>;
  _rawLrc?: string;
  _rawLrcPromise?: Promise<string>;
  cover: string;
  lrc: string;
}

export type PlayerInstance = {
  aplayer: APlayerType;
  audioRef: HTMLAudioElement;
  audioStatus: {
    duration: number;
    playedTime: number;
    playStatus?: boolean;
  };
  skipForwardTimeout?: ReturnType<typeof setTimeout> | null;
  error?: () => void;
  toggle: () => void;
  setVolume: (volume: number, triggerEvent: boolean) => void;
  skipBack: () => void;
  skipForward: () => void;
  toggleList: () => void;
  play: () => void;
  pause: () => void;
  seek?: (time: number) => void;
  setAudio?: (audio: any) => void;
  loadLyric?: (defaultLyric: [number, string][], index: number) => Promise<void>;
  updateLyric?: () => void;
  setNotice?: (text: string, time?: number, opacity?: number) => void;
};

export interface SongMeta {
  title?: string | null;
  artist?: string | null;
}

export type WordItem = [
  position: [start: number, duration: number],
  text: string,
  lineIndex: number,
  wordIndex: number,
];

export type LineItem = [start: number, duration: number, stack: WordItem[]];

export type DWRCItem = LineItem;
export type DwrcItem = [number, number, any[]];

export interface TranslationLrcLine {
  time: number;
  text: string;
  /** 空行来源分类：blank=纯空时间戳行（句尾清屏），placeholder=// 或纯音乐等显式占位符 */
  emptyKind?: "blank" | "placeholder";
}

export interface MainLyricAnchor {
  time: number;
  text: string;
  /** 逐字歌词该行最后一个字的结束时间（毫秒），仅逐字模式存在 */
  end?: number;
  /** 逐字歌词按归一化文本逐字符对应的起唱时间（毫秒），仅逐字模式存在 */
  charTimes?: number[];
}

export interface ExtractedMainLyricData {
  anchors: MainLyricAnchor[];
  /** 逐行主歌词中显式存在的空行时间戳列表（毫秒），用于逐行模式判断停顿 */
  emptyTimes: number[];
  isDwrc: boolean;
}

export interface TranslationBlankPruneResult {
  lines: TranslationLrcLine[];
  removedCount: number;
}

export type MainLyricSourcePayload =
  | {
      kind: "dwrc";
      dwrc: DWRCItem[];
    }
  | {
      kind: "line";
      lyrics: [number, string][];
      isOriginalLrc: boolean;
    };

export interface TranslationAlignStats {
  aligned: boolean;
  reason: string;
  totalCount: number;
  bridgedCount: number;
  matchedCount: number;
  adjustedCount: number;
  rolledBackCount: number;
  maxShiftMs: number;
  avgShiftMs: number;
}

export interface TranslationAlignResult {
  lines: TranslationLrcLine[];
  stats: TranslationAlignStats;
}

export interface NormalizedAnchor {
  time: number;
  norm: string;
  charTimes?: number[];
}

export interface BridgedTrEntry {
  trIdx: number;
  bridgeIdx: number;
  origTime: number;
  bridgeNorm: string;
  isEmptyTr: boolean;
}

export type TrSourceType = "none" | "original" | "pilfer";

export interface LoadedTranslationResult {
  lines: TranslationLrcLine[];
  source: TrSourceType;
}

export interface PilferAlignResult {
  text: string;
  offset: number;
}

export interface LyricEntry {
  index: number;
  normalized: string;
  original: string;
  startMs: number | null;
  hasStrippedPrefix?: boolean;
}

export interface MatchResult {
  sourceIdx: number;
  pilferIdx: number;
}

export interface MatchedTimelinePair {
  sourceIdx: number;
  pilferIdx: number;
  sourceStartMs: number;
  pilferStartMs: number;
  delta: number;
  isFirstLine: boolean;
  isContinuous: boolean;
  isMerged: boolean;
}

export interface AnchorUnitMatch {
  sourceIdx: number;
  pilferIdx: number;
  sourceCount: number;
  pilferCount: number;
}

export interface TimelineEvalResult {
  valid: boolean;
  offset: number;
  reason?: string;
}

export interface LineInterludeWindow {
  startMs: number;
  endMs: number;
}

export type YarnPokeOutcome = "ignored" | "squish" | "hint" | "toggle";

export interface DwrcRealLineBounds {
  firstRealIdx: number;
  lastRealIdx: number;
}

export interface DwrcTimelinePoint {
  time: number;
  x: number;
}

export interface DwrcLineCache {
  wrapEl: Element;
  dwrcSourceRef: unknown;
  lineKey: string;
  proMode: boolean;
  spans: HTMLElement[];
  starts: Float64Array;
  durations: Float64Array;
  clipStates: Float64Array;
  timeline: DwrcTimelinePoint[];
  timelineCursor: number;
}
