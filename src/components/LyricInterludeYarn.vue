<template>
  <div class="lrc-all interlude-yarn" aria-label="Interlude">
    <!-- 左猫爪（保持原倾角，与毛线球同步缩放，自带淡淡的歌词蓝粉渐变且不外溢） -->
    <div class="interlude-paw interlude-paw-left">
      <Icon size="20" color="currentColor">
        <Paw />
      </Icon>
    </div>

    <!-- 中间：卡通 × 赛博朋克毛线球（保持原本配色，仅柔和缩放；连戳 5 次开启 / 2 次关闭彩蛋） -->
    <div class="yarn-ball-stage" @click="handleYarnPoke" @dblclick="handleYarnDblClick">
      <svg
        class="yarn-ball-svg"
        :class="{ 'is-poked': isPoked }"
        viewBox="0 0 36 36"
        width="26"
        height="26"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <clipPath :id="clipId">
            <circle cx="17" cy="17" r="10.2" />
          </clipPath>
          <linearGradient
            :id="bgGradId"
            x1="6"
            y1="6"
            x2="28"
            y2="28"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stop-color="#00e5ff" stop-opacity="0.24" />
            <stop offset="52%" stop-color="currentColor" stop-opacity="0.14" />
            <stop offset="100%" stop-color="#ff4da6" stop-opacity="0.28" />
          </linearGradient>
          <linearGradient
            :id="cyberStrandId"
            x1="7"
            y1="9"
            x2="27"
            y2="25"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stop-color="#00e5ff" />
            <stop offset="100%" stop-color="#ff4da6" />
          </linearGradient>
        </defs>

        <!-- 极轻赛博脉冲光环 -->
        <circle
          class="yarn-cyber-ring"
          cx="17"
          cy="17"
          r="13.2"
          :stroke="`url(#${cyberStrandId})`"
          stroke-width="1.15"
          stroke-dasharray="5 4 2 5"
          stroke-linecap="round"
        />

        <!-- 俏皮卷曲的毛线尾线头 -->
        <path
          class="yarn-tail"
          d="M 25.1 22.8 C 28.6 23.8, 30.8 27.2, 27.5 29.1 C 25.1 30.5, 27.6 33.1, 32.5 31.6"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
        />
        <path
          d="M 27.5 29.1 C 25.4 30.3, 27.6 32.9, 32.3 31.6"
          :stroke="`url(#${cyberStrandId})`"
          stroke-width="1.2"
          stroke-linecap="round"
          opacity="0.85"
        />

        <!-- 毛线球主体底色 -->
        <circle cx="17" cy="17" r="10.2" :fill="`url(#${bgGradId})`" />

        <!-- 交错缠绕的卡通毛线纹理 -->
        <g :clip-path="`url(#${clipId})`">
          <!-- 第一组斜向缠绕（左下半圆） -->
          <path
            d="M 6 19.5 C 11 16.5, 16.5 19.5, 21 28.5"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
          />
          <path
            d="M 5.5 23.5 C 10 21, 14.5 23.5, 17.5 29"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            opacity="0.82"
          />
          <path
            d="M 8 15.6 C 13.2 13, 19.2 16.2, 24.8 26.2"
            :stroke="`url(#${cyberStrandId})`"
            stroke-width="1.65"
            stroke-linecap="round"
            opacity="0.88"
          />

          <!-- 第二组反向弧线缠绕（中上主束） -->
          <path
            d="M 9.2 6.8 C 14.2 12.2, 20.6 14.8, 28 13.8"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
          />
          <path
            d="M 6.8 10.6 C 12.6 15.8, 19.8 18.2, 28.2 17.5"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
          />
          <path
            d="M 14.2 5.6 C 18.2 9.4, 22.8 10.8, 27.6 10.2"
            stroke="currentColor"
            stroke-width="1.65"
            stroke-linecap="round"
            opacity="0.82"
          />

          <!-- 第三组补弧高光 -->
          <path
            d="M 19.2 17.2 C 21.8 14.2, 25.2 12.6, 28.5 12.4"
            stroke="#00e5ff"
            stroke-width="1.25"
            stroke-linecap="round"
            opacity="0.7"
          />

          <!-- 卡通圆润高光弧 -->
          <path
            d="M 10.5 11.1 A 7.4 7.4 0 0 1 15.2 8.7"
            stroke="#ffffff"
            stroke-width="1.6"
            stroke-linecap="round"
            opacity="0.78"
          />
        </g>

        <!-- 卡通加粗外轮廓 -->
        <circle cx="17" cy="17" r="10.2" stroke="currentColor" stroke-width="2" />

        <!-- 赛博像素小星芒 -->
        <path
          class="yarn-sparkle"
          d="M 29.2 4.6 L 30 6.8 L 32.2 7.6 L 30 8.4 L 29.2 10.6 L 28.4 8.4 L 26.2 7.6 L 28.4 6.8 Z"
          fill="#00e5ff"
        />
      </svg>
    </div>

    <!-- 右猫爪（保持原倾角，与左爪及毛线球同步缩放，自带淡淡的歌词蓝粉渐变且不外溢） -->
    <div class="interlude-paw interlude-paw-right">
      <Icon size="20" color="currentColor">
        <Paw />
      </Icon>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, useId, onBeforeUnmount } from "vue";
import { useI18n } from "vue-i18n";
import { Icon } from "@vicons/utils";
import Paw from "@vicons/ionicons5/es/Paw.js";
import { mainStore } from "@/store";
import { ENABLE_CYBER_LYRIC_EASTER_EGG, createYarnPokeTracker } from "@/utils/lyricInterlude";

const store = mainStore();
const { t } = useI18n();

const uid = useId();
const clipId = `yarn-clip-${uid}`;
const bgGradId = `yarn-bg-${uid}`;
const cyberStrandId = `yarn-cyber-${uid}`;

const isPoked = ref(false);
const pokeTracker = createYarnPokeTracker();
let pokeRafId: number | null = null;
let pokeAnimTimer: ReturnType<typeof setTimeout> | null = null;

const clearPokeFeedbackTimers = () => {
  if (pokeRafId !== null) {
    cancelAnimationFrame(pokeRafId);
    pokeRafId = null;
  }
  if (pokeAnimTimer !== null) {
    clearTimeout(pokeAnimTimer);
    pokeAnimTimer = null;
  }
};

const triggerPokeSquish = () => {
  clearPokeFeedbackTimers();
  isPoked.value = false;
  pokeRafId = requestAnimationFrame(() => {
    pokeRafId = null;
    isPoked.value = true;
    pokeAnimTimer = setTimeout(() => {
      isPoked.value = false;
      pokeAnimTimer = null;
    }, 240);
  });
};

const handleYarnDblClick = (e: MouseEvent) => {
  if (!ENABLE_CYBER_LYRIC_EASTER_EGG) return;
  // 防止快速连戳毛线球时误触发底栏的双击常驻进度图标事件
  e.stopPropagation();
};

const handleYarnPoke = (e: MouseEvent) => {
  if (!ENABLE_CYBER_LYRIC_EASTER_EGG) return;
  e.stopPropagation();

  const outcome = pokeTracker.poke(store.playerCyberLyricTransition);
  if (outcome === "ignored") return;

  triggerPokeSquish();

  if (outcome === "hint") {
    ElMessage({
      message: t("components.music.yarnPokeHint"),
      grouping: true,
    });
  } else if (outcome === "toggle") {
    store.playerCyberLyricTransition = !store.playerCyberLyricTransition;
    ElMessage({
      message: store.playerCyberLyricTransition
        ? t("components.music.cyberTransitionEnabled")
        : t("components.music.cyberTransitionDisabled"),
      grouping: true,
    });
  }
};

onBeforeUnmount(() => {
  clearPokeFeedbackTimers();
  pokeTracker.dispose();
});
</script>

<style lang="scss" scoped>
.interlude-yarn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  height: 100%;
  width: 100%;
  color: var(--footer-music-paw-icon-color);
  user-select: none;

  .interlude-paw {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    will-change: transform, color;

    &.interlude-paw-left {
      animation:
        paw-scale-left 2.6s ease-in-out infinite,
        paw-tint-breathe 2.6s ease-in-out infinite;
    }

    &.interlude-paw-right {
      animation:
        paw-scale-right 2.6s ease-in-out infinite,
        paw-tint-breathe 2.6s ease-in-out infinite;
    }
  }

  .yarn-ball-stage {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--footer-music-paw-icon-color);
    will-change: transform;
    animation: yarn-scale-breathe 2.6s ease-in-out infinite;
  }

  .yarn-ball-svg {
    display: block;
    overflow: visible;

    &.is-poked {
      animation: yarn-poke-squish 0.24s cubic-bezier(0.34, 1.56, 0.64, 1);
    }
  }

  .yarn-cyber-ring {
    transform-origin: 17px 17px;
    animation: cyber-ring-orbit 7.2s linear infinite;
  }

  .yarn-sparkle {
    transform-origin: 29.2px 7.6px;
    animation: cyber-sparkle 2.2s ease-in-out infinite;
  }
}

// 爪爪本体内部淡淡的蓝粉渐变（不加外发光，绝不漏出爪爪边缘）：
// 缩小时偏歌词淡蓝 rgba(176, 224, 230, 1)，放大时偏歌词淡粉 rgba(255, 182, 193, 1)
@keyframes paw-tint-breathe {
  0%,
  100% {
    color: color-mix(in srgb, var(--footer-music-paw-icon-color) 62%, rgba(176, 224, 230, 1) 38%);
  }

  50% {
    color: color-mix(in srgb, var(--footer-music-paw-icon-color) 62%, rgba(255, 182, 193, 1) 38%);
  }
}

@keyframes yarn-scale-breathe {
  0%,
  100% {
    transform: scale(0.88);
  }

  50% {
    transform: scale(1.1);
  }
}

// 两只爪爪保持原本的 -18deg / +18deg 倾角不旋转，与毛线球完全同步缩放
@keyframes paw-scale-left {
  0%,
  100% {
    transform: rotate(-18deg) scale(0.88);
  }

  50% {
    transform: rotate(-18deg) scale(1.1);
  }
}

@keyframes paw-scale-right {
  0%,
  100% {
    transform: rotate(18deg) scale(0.88);
  }

  50% {
    transform: rotate(18deg) scale(1.1);
  }
}

@keyframes cyber-ring-orbit {
  0% {
    transform: rotate(0deg);
    opacity: 0.3;
  }

  50% {
    transform: rotate(180deg);
    opacity: 0.52;
  }

  100% {
    transform: rotate(360deg);
    opacity: 0.3;
  }
}

@keyframes cyber-sparkle {
  0%,
  100% {
    opacity: 0.3;
    transform: scale(0.72);
  }

  50% {
    opacity: 0.95;
    transform: scale(1.15);
  }
}

@keyframes yarn-poke-squish {
  0% {
    transform: scale(1, 1);
  }
  35% {
    transform: scale(1.16, 0.84);
  }
  70% {
    transform: scale(0.94, 1.07);
  }
  100% {
    transform: scale(1, 1);
  }
}

@media (prefers-reduced-motion: reduce) {
  .interlude-yarn {
    .interlude-paw-left {
      animation: none;
      color: var(--footer-music-paw-icon-color);
      transform: rotate(-18deg);
    }

    .interlude-paw-right {
      animation: none;
      color: var(--footer-music-paw-icon-color);
      transform: rotate(18deg);
    }

    .yarn-ball-stage,
    .yarn-ball-svg.is-poked,
    .yarn-cyber-ring,
    .yarn-sparkle {
      animation: none;
    }
  }
}
</style>
