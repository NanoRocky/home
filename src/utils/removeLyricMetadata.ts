import metadataKeywords from "@/assets/metadata_Keywords.json";
import { mainStore } from "@/store";
import { getLrcMetaDataWords } from "@/api";
import { devLog } from "@/utils/debugLog";
import i18n from "@/locales";

import type { MetadataConfig, MetadataRule } from "@/typings/store";
import type { SongMeta } from "@/typings/player";
export type { MetadataConfig, MetadataRule };

// 调试开关：是否允许加载远端元数据规则 JSON；改为 false 时跳过缓存与远端请求，强制使用本地 metadata_Keywords.json
const ENABLE_REMOTE_METADATA_KEYWORDS = false;

export const isInstrumentalLyric = (text?: string | null): boolean => {
  if (!text) return false;
  return /纯音乐[，,\s\-_*•]*(?:请您?欣赏|无歌词)?|此歌曲为(?:没有填词的)?(?:纯音乐|DJ(?:舞曲)?|伴奏|器乐)|Instrumental|インストゥルメンタル/i.test(
    text,
  );
};

type LineType =
  "RULE_META" | "BRACKET_META" | "SOFT_BACKING_META" | "SOFT_VOCAL_META" | "EMPTY" | "REAL";

interface CompiledMetadataRules {
  strict: RegExp[];
  softBacking: RegExp[];
  softVocal: RegExp[];
  interlude: RegExp[];
}

// 连续声部歧义弱元数据行最大试探上限（防止全曲每行均带声部前缀的对唱歌被穿透）
const MAX_CONSECUTIVE_SOFT_META = 4;

let cachedCompiledRules: CompiledMetadataRules | null = null;
let lastRawConfigRef: any = null;

function compileRuleList(ruleList?: MetadataRule[]): RegExp[] {
  const compiled: RegExp[] = [];
  if (Array.isArray(ruleList)) {
    for (const rule of ruleList) {
      if (rule && typeof rule.pattern === "string") {
        try {
          compiled.push(new RegExp(rule.pattern, "i"));
        } catch (e) {
          console.error(
            `[DWRC-Metadata] ${i18n.global.t("console.metadata.compileRuleFailed", { name: rule.name })}`,
            e,
          );
        }
      }
    }
  }
  return compiled;
}

function compileRules(config: MetadataConfig): CompiledMetadataRules {
  if (config === lastRawConfigRef && cachedCompiledRules) {
    return cachedCompiledRules;
  }
  lastRawConfigRef = config;

  const fallbackSoftRules = (metadataKeywords as MetadataConfig).soft_rules || [];
  const rawSoftRules = Array.isArray(config?.soft_rules) ? config.soft_rules : fallbackSoftRules;
  const fallbackInterludeRules = (metadataKeywords as MetadataConfig).interlude_rules || [];
  const rawInterludeRules = Array.isArray(config?.interlude_rules)
    ? config.interlude_rules
    : fallbackInterludeRules;

  cachedCompiledRules = {
    strict: compileRuleList(config?.rules),
    softBacking: compileRuleList(
      rawSoftRules.filter((rule) => rule?.name === "backing_vocal_credits_soft"),
    ),
    softVocal: compileRuleList(
      rawSoftRules.filter((rule) => rule?.name !== "backing_vocal_credits_soft"),
    ),
    interlude: compileRuleList(rawInterludeRules),
  };
  return cachedCompiledRules;
}

/**
 * 同步获取当前生效的间奏标记正则列表（interlude_rules）：
 * - 遵循 ENABLE_REMOTE_METADATA_KEYWORDS 调试开关；
 * - 优先使用已缓存的远端配置，若远端未加载或旧版远端 JSON 尚无该字段则回退本地配置；
 * - 复用 compileRules 引用缓存，同步高频调用零重复编译开销。
 */
export function getCompiledInterludeRulesSync(): RegExp[] {
  if (!ENABLE_REMOTE_METADATA_KEYWORDS) {
    return compileRules(metadataKeywords as MetadataConfig).interlude;
  }
  let cached: MetadataConfig | null = null;
  try {
    const store = mainStore();
    if (store?.LrcMetaDataCache && Array.isArray(store.LrcMetaDataCache.rules)) {
      cached = store.LrcMetaDataCache;
    }
  } catch {
    // Pinia 尚未初始化时安全回退本地配置
  }
  return compileRules(cached || (metadataKeywords as MetadataConfig)).interlude;
}

async function loadKeywords(): Promise<MetadataConfig> {
  if (!ENABLE_REMOTE_METADATA_KEYWORDS) {
    return metadataKeywords as MetadataConfig;
  }
  const store = mainStore();
  if (store.LrcMetaDataCache && Array.isArray(store.LrcMetaDataCache.rules)) {
    return store.LrcMetaDataCache;
  }
  if (store.LrcMetaDataLoading) {
    while (store.LrcMetaDataLoading) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return store.LrcMetaDataCache && Array.isArray(store.LrcMetaDataCache.rules)
      ? store.LrcMetaDataCache
      : (metadataKeywords as MetadataConfig);
  }
  if (!store.playerLyricMetadataByServer) {
    store.LrcMetaDataCache = metadataKeywords as MetadataConfig;
    return store.LrcMetaDataCache;
  }
  store.LrcMetaDataLoading = true;
  try {
    const res = await getLrcMetaDataWords();
    const remoteConfig = res?.rules ? res : res?.data?.rules ? res.data : null;
    if (remoteConfig && Array.isArray(remoteConfig.rules)) {
      store.LrcMetaDataCache = remoteConfig;
    } else {
      store.LrcMetaDataCache = metadataKeywords as MetadataConfig;
    }
  } catch (error) {
    store.LrcMetaDataCache = metadataKeywords as MetadataConfig;
  } finally {
    store.LrcMetaDataLoading = false;
  }
  return store.LrcMetaDataCache || (metadataKeywords as MetadataConfig);
}

/**
 * 剔除歌词中的元数据信息
 * 支持 LRC 逐行、网易云 YRC 逐字、QQ QRC 逐字三种格式
 * @param lrcText 原始歌词文本
 * @param isPilfering 是否正在进行偷歌词比对
 * @param songMeta 当前曲目的标题与歌手信息（避免切歌加载时误读上一首缓存）
 * @param silent 是否静默执行（不输出开发调试日志，供内部锚点清洗复用）
 * @returns 去除头部和尾部元数据后的歌词文本
 */
export async function removeLyricMetadata(
  lrcText: string,
  isPilfering = false,
  songMeta?: SongMeta,
  silent = false,
): Promise<string> {
  if (!lrcText || typeof lrcText !== "string") {
    return "";
  }
  const rawConfig = await loadKeywords();
  const compiledRules = compileRules(rawConfig);
  const store = mainStore();

  const logMeta = (key: string, params?: Record<string, any>, ...rest: any[]) => {
    if (!silent && import.meta.env.DEV && store.setV && store.devDebugLog) {
      devLog("DWRC-Metadata", params ? i18n.global.t(key, params) : i18n.global.t(key), ...rest);
    }
  };

  const normalizedText = lrcText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/([^\n\[\]])\s*(\[\d+,\s*\d+\])/g, "$1\n$2")
    .replace(/([^\n\[\]])\s*(\[\d{1,2}:\d{1,2}(?:\.\d{1,3})?\])/g, "$1\n$2")
    .replace(/\[(\d):(\d{2}(?:[.:]\d{1,3})?)\]/g, "[0$1:$2]");

  const lines = normalizedText.split("\n");
  logMeta("console.metadata.startProcess", {
    rules:
      compiledRules.strict.length +
      compiledRules.softBacking.length +
      compiledRules.softVocal.length,
    lines: lines.length,
  });

  let lrcTitle = "";
  let lrcArtist = "";
  for (const line of lines) {
    const tiMatch = line.match(/^\[ti:\s*(.*?)\s*\]/i);
    if (tiMatch && tiMatch[1]) lrcTitle = tiMatch[1].trim();
    const arMatch = line.match(/^\[ar:\s*(.*?)\s*\]/i);
    if (arMatch && arMatch[1]) lrcArtist = arMatch[1].trim();
    if (lrcTitle && lrcArtist) break;
  }

  const rawTitle = songMeta?.title || lrcTitle || store.playerTitle;
  const rawArtist = songMeta?.artist || lrcArtist || store.playerArtist;
  const title = rawTitle ? rawTitle.replace(/\s+/g, "").toLowerCase() : "";
  const artist = rawArtist ? rawArtist.replace(/\s+/g, "").toLowerCase() : "";

  const getLineType = (line: string): LineType => {
    // 识别带时间戳包裹的 LRC 标签元数据行（如 [00:00.56][by:谐星七十六号]、[00:00.00][ti:xxx]），
    // 防止剥除方括号后误判为 EMPTY 而残留在歌词开头
    const trimmedRaw = line.trim();
    const withoutTimestamps = trimmedRaw
      .replace(/\[\d{1,2}:\d{1,2}(?:[.:]\d{1,3})?\]/g, "")
      .replace(/\[\d+,\s*\d+\]/g, "")
      .trim();
    if (
      withoutTimestamps &&
      withoutTimestamps !== trimmedRaw &&
      /^(?:\[(?:ti|ar|al|by|offset|ch|re|ve|au|la|length|hash|sign|total|qq|id):[^\]]*\]\s*)+$/i.test(
        withoutTimestamps,
      )
    ) {
      logMeta("console.metadata.matchRule", { text: withoutTimestamps });
      return "RULE_META";
    }

    const temp = line
      .replace(/\[[^\]]*\]/g, "")
      .replace(/\(\d+,\d+(?:,\d+)?\)/g, "")
      .replace(/<-?\d[\d:.,\s-]*>/g, "")
      .replace(/\{[^}]*\}/g, "");
    const pureText = temp.trim().normalize("NFKC");

    // 空行或纯符号
    if (!/[a-zA-Z0-9\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af]/.test(pureText)) {
      return "EMPTY";
    }

    // 独立成行的声部提示（如 "合："、"男："、"女："、"合唱：" 等）视为正文，不予抹除
    if (
      /^[（(\[{【《「〖『]?\s*(?:男|女|合|[男女合]声|[男女合]唱|全员|众人|群星|独白|对白|旁白|念白|合奏)\s*[:：]?\s*[）)\]}】》」〗』]?\s*[:：]?$/i.test(
        pureText,
      )
    ) {
      return "REAL";
    }

    // 匹配 歌名-歌手名 或 歌手名-歌名
    if (title && artist) {
      const pt = pureText.replace(/\s+/g, "").toLowerCase();
      if (pt === `${title}-${artist}` || pt === `${artist}-${title}`) {
        logMeta("console.metadata.matchTitleArtist", { text: pureText });
        return "RULE_META";
      }
    }

    // 显式间奏标记（由 interlude_rules 独立定义，如 -MUSIC- / 【MUSIC】 / （间奏） / （纯音乐间奏））
    // 交由下游 lyricInterlude 提取逐行间奏窗口并过滤展示，不在此处被元数据规则或 BRACKET_META 提前吃掉
    for (const rule of compiledRules.interlude) {
      if (rule.test(pureText)) {
        return "REAL";
      }
    }

    // 确定规则匹配（命中规则的无论是否带冒号均为元数据，如 "作词："、"后期："、"MV团队：" 等）
    for (const rule of compiledRules.strict) {
      if (rule.test(pureText)) {
        logMeta("console.metadata.matchRule", { text: pureText });
        return "RULE_META";
      }
    }

    // 偏幕后职员向的和声/合声/伴唱/配唱词（如 "合声：阿南Sara"、"男和声：Jason嘉"）
    for (const rule of compiledRules.softBacking) {
      if (rule.test(pureText)) {
        return "SOFT_BACKING_META";
      }
    }

    // 易与歌词声部提示混淆的合唱/男女声/领唱/独唱词（如 "合唱：..."、"男声：..."）
    for (const rule of compiledRules.softVocal) {
      if (rule.test(pureText)) {
        return "SOFT_VOCAL_META";
      }
    }

    // 全闭合书名号/实心括号包裹，例如《晴天》、【文案】、〖网易飓风计划〗
    // 日文/繁体直角引号 「...」 / 『...』 常用于歌词台词引用或强调句（含同名点题句如「ありがとう」），
    // 不直接判为元数据；仅在内部为显式制作表小标题时才视为 BRACKET_META
    if (/^(?:《[^《》]+》|【[^【】]+】|〖[^〖〗]+〗)$/.test(pureText)) {
      logMeta("console.metadata.matchBracket", { text: pureText });
      return "BRACKET_META";
    }
    const cornerQuoteMatch = pureText.match(/^(?:「([^「」]+)」|『([^『』]+)』)$/);
    if (cornerQuoteMatch) {
      const inner = (cornerQuoteMatch[1] || cornerQuoteMatch[2] || "").trim();
      const innerNorm = inner.replace(/\s+/g, "").toLowerCase();
      if (
        /^(?:制作名单|演职员表|演员表|配音表|角色表|文案|简介|声明|备注|特别鸣谢|鸣谢|staff|cast|credits?)$/i.test(
          innerNorm,
        )
      ) {
        logMeta("console.metadata.matchBracket", { text: pureText });
        return "BRACKET_META";
      }
    }

    // 独立成行的歌手/角色名冒号提示（如 "周深："、"周杰伦 / 费玉清：" 等）视为正文
    const colonMatch = pureText.match(/^(.+?)[:：][）)\]}】\s]*$/);
    if (colonMatch) {
      const prefix = colonMatch[1].replace(/^[（(\[{【《「〖『]|[）)\]}】》」〗』]$/g, "").trim();
      const cleanPrefix = prefix.replace(/\s+/g, "").toLowerCase();

      if (
        cleanPrefix &&
        !/^(?:制作名单|演职员表|演员表|配音表|角色表|cast|credits?|特别鸣谢|鸣谢)$/i.test(
          cleanPrefix,
        )
      ) {
        return "REAL";
      }
    }

    return "REAL";
  };

  const lineTypes: LineType[] = lines.map((line) => getLineType(line));
  const isStrictMeta = (t: LineType): boolean => t === "RULE_META" || t === "BRACKET_META";
  const isSoftMeta = (t: LineType): boolean => t === "SOFT_BACKING_META" || t === "SOFT_VOCAL_META";

  let endOfTopMetaIndex = -1;
  let firstRuleMetaTopIndex = -1;
  let lastRuleMetaTopIndex = -1;
  let topRuleMetaCount = 0;
  let consecutiveRealCount = 0;
  let consecutiveSoftCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const type = lineTypes[i];
    if (type === "RULE_META" || type === "BRACKET_META") {
      if (consecutiveRealCount < 2) {
        // 仅允许确定规则元数据（RULE_META）给前面的声部弱元数据担保，纯括号行不可担保
        if (type === "BRACKET_META" && consecutiveSoftCount > 0) {
          break;
        }
        endOfTopMetaIndex = i;
        if (type === "RULE_META") {
          if (firstRuleMetaTopIndex === -1) {
            firstRuleMetaTopIndex = i;
          }
          lastRuleMetaTopIndex = i;
          topRuleMetaCount++;
        }
        consecutiveRealCount = 0;
        consecutiveSoftCount = 0;
      } else {
        break;
      }
    } else if (isSoftMeta(type)) {
      // 若前面已经进入正文（出现 REAL 行），不再把后续声部行当制作表试探
      if (consecutiveRealCount > 0) {
        consecutiveRealCount++;
        if (consecutiveRealCount >= 2 && endOfTopMetaIndex !== -1) {
          break;
        }
        if (consecutiveRealCount >= 3 && endOfTopMetaIndex === -1) {
          break;
        }
        continue;
      }
      consecutiveSoftCount++;
      if (consecutiveSoftCount > MAX_CONSECUTIVE_SOFT_META) {
        break;
      }
    } else if (type === "REAL") {
      // SOFT_META 后面紧跟着正常歌词（而非确定元数据）-> 立即停止，完整保留这些声部行
      if (consecutiveSoftCount > 0) {
        break;
      }
      consecutiveRealCount++;
      if (consecutiveRealCount >= 2 && endOfTopMetaIndex !== -1) {
        break;
      }
      if (consecutiveRealCount >= 3 && endOfTopMetaIndex === -1) {
        break;
      }
    }
  }

  if (endOfTopMetaIndex !== -1) {
    // 吸收紧跟在顶部元数据块之后的空行或纯符号分隔行（如 "-♫-"、"---" 等），
    // 与底部元数据块前向吸收 EMPTY 保持对称
    while (endOfTopMetaIndex + 1 < lines.length && lineTypes[endOfTopMetaIndex + 1] === "EMPTY") {
      endOfTopMetaIndex++;
    }
  }

  let startOfBottomMetaIndex = lines.length;
  let foundBottomMeta = false;
  let foundBottomRuleMeta = false;
  let consecutiveRealInBottom = 0;
  let trailingSoftCount = 0;
  let bottomLeadingSoftCount = 0;

  for (let i = lines.length - 1; i > endOfTopMetaIndex; i--) {
    const type = lineTypes[i];
    const isTag = /^\[(?:ti|ar|al|by|offset|ch):/i.test(lines[i].trim());

    if (type === "RULE_META" || type === "BRACKET_META" || isTag) {
      if (!foundBottomMeta && trailingSoftCount > 0 && type === "BRACKET_META") {
        break;
      }
      foundBottomMeta = true;
      if (type === "RULE_META" || isTag) {
        foundBottomRuleMeta = true;
      }
      startOfBottomMetaIndex = i;
      consecutiveRealInBottom = 0;
      trailingSoftCount = 0;
      bottomLeadingSoftCount = 0;
    } else if (type === "EMPTY") {
      if (foundBottomMeta) {
        startOfBottomMetaIndex = i;
      }
    } else if (isSoftMeta(type)) {
      if (!foundBottomMeta) {
        // 文件最末尾遇到弱元数据，向上试探不超过上限，看上方是否紧邻确定规则元数据
        trailingSoftCount++;
        if (trailingSoftCount > MAX_CONSECUTIVE_SOFT_META) {
          break;
        }
      } else {
        // 情况 A（两类弱元数据通用）：上方仍存在确定规则元数据（被夹在底部制作表内部）-> 吸收
        let hasUpperRuleMeta = false;
        let upperSoftSeen = 1;
        for (let k = i - 1; k > endOfTopMetaIndex; k--) {
          const kt = lineTypes[k];
          if (kt === "EMPTY") continue;
          if (kt === "RULE_META") {
            hasUpperRuleMeta = true;
            break;
          }
          if (isSoftMeta(kt)) {
            upperSoftSeen++;
            if (upperSoftSeen > MAX_CONSECUTIVE_SOFT_META) break;
            continue;
          }
          break;
        }
        if (hasUpperRuleMeta && foundBottomRuleMeta) {
          startOfBottomMetaIndex = i;
          consecutiveRealInBottom = 0;
          continue;
        }

        // 情况 B（仅偏幕后职员向的和声/合声/伴唱/配唱词）：
        // 紧贴底部确定制作表正上方且中间无空行（如 合声：阿南Sara 紧接 混音：于子将）-> 吸收；
        // 高歧义的 合唱/男女声/领唱/独唱 不走此分支，保证绝不误删歌曲最后一句合唱歌词
        if (
          type === "SOFT_BACKING_META" &&
          foundBottomRuleMeta &&
          bottomLeadingSoftCount < MAX_CONSECUTIVE_SOFT_META &&
          i + 1 === startOfBottomMetaIndex &&
          lineTypes[i + 1] !== "EMPTY"
        ) {
          startOfBottomMetaIndex = i;
          bottomLeadingSoftCount++;
          consecutiveRealInBottom = 0;
        } else {
          break;
        }
      }
    } else {
      // type === "REAL"
      if (!foundBottomMeta) {
        if (trailingSoftCount > 0) {
          break;
        }
        const prev1 = i - 1 > endOfTopMetaIndex ? lineTypes[i - 1] : "REAL";
        const prev2 = i - 2 > endOfTopMetaIndex ? lineTypes[i - 2] : "REAL";
        if (isStrictMeta(prev1) || isStrictMeta(prev2)) {
          consecutiveRealInBottom++;
          if (consecutiveRealInBottom > 1) {
            break;
          }
        } else {
          break;
        }
      } else {
        const prev1 = i - 1 > endOfTopMetaIndex ? lineTypes[i - 1] : "REAL";
        const prev2 = i - 2 > endOfTopMetaIndex ? lineTypes[i - 2] : "REAL";
        if (isStrictMeta(prev1) || isStrictMeta(prev2)) {
          startOfBottomMetaIndex = i;
        } else {
          break;
        }
      }
    }
  }

  // 检查顶部与底部元数据块之间是否仍有正文歌词（防止误伤极短 1 行歌词被夹在头尾制作表中的情况）
  let hasRealBody = false;
  for (let i = endOfTopMetaIndex + 1; i < startOfBottomMetaIndex; i++) {
    if (lineTypes[i] === "REAL" || isSoftMeta(lineTypes[i])) {
      hasRealBody = true;
      break;
    }
  }

  const finalLines: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const type = lineTypes[i];

    // 过滤掉顶部的元数据和空行（SOFT_META 仅在后续存在确定规则元数据时才剔除；
    // 被夹在顶部确定规则元数据之间的单行歌名/未命中制作项，或紧贴顶部多条制作表之上的单行标题，也一并剔除）
    if (i <= endOfTopMetaIndex) {
      const isSandwichedInTopMeta =
        type === "REAL" &&
        hasRealBody &&
        i < lastRuleMetaTopIndex &&
        ((firstRuleMetaTopIndex !== -1 && i > firstRuleMetaTopIndex) || topRuleMetaCount >= 2);
      if (
        type === "RULE_META" ||
        type === "BRACKET_META" ||
        (isSoftMeta(type) && i < lastRuleMetaTopIndex) ||
        isSandwichedInTopMeta ||
        type === "EMPTY" ||
        /^\[(?:ti|ar|al|by|offset|ch):/i.test(lines[i].trim())
      ) {
        continue;
      }
    }

    if (i >= startOfBottomMetaIndex) {
      continue;
    }

    finalLines.push(lines[i]);
  }

  const isVerbatimFormat = /\[\d+,\s*\d+\]/.test(normalizedText);
  const buildInstrumentalFallback = () => {
    const instText = i18n.global.t("components.music.instrumental") || "纯音乐，请欣赏";
    return isVerbatimFormat ? `[0,5000](0,5000)${instText}` : `[00:00.00]${instText}`;
  };

  const strippedCount = lines.length - finalLines.length;
  if (strippedCount > 0) {
    logMeta("console.metadata.strippedSummary", {
      stripped: strippedCount,
      remaining: finalLines.length,
    });
    if (!isPilfering && finalLines.length > 0) {
      logMeta("console.metadata.firstLineAfterStrip", undefined, finalLines[0]);
    }
    if (finalLines.length === 0) {
      if (!isPilfering) {
        logMeta("console.metadata.emptyFallbackInstrumental");
        return buildInstrumentalFallback();
      }
      return "";
    }
    return finalLines.join("\n");
  }

  if (finalLines.length === 0) {
    if (!isPilfering) {
      logMeta("console.metadata.emptyFallbackInstrumental");
      return buildInstrumentalFallback();
    }
    return "";
  }

  return lrcText;
}
