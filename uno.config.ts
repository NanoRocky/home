import {
  defineConfig,
  presetIcons,
  presetTypography,
  presetWind4,
  transformerDirectives,
  transformerVariantGroup,
} from "unocss";

export default defineConfig({
  presets: [
    presetWind4({
      // 同步项目现有的 [data-theme="light" | "dark"] 主题切换机制
      dark: {
        light: '[data-theme="light"]',
        dark: '[data-theme="dark"]',
      },
      // 关闭 Reset 避免覆盖 Element Plus 与现有 SCSS 基础样式
      preflights: {
        reset: false,
      },
    }),
    presetIcons({
      scale: 1.2,
      extraProperties: {
        display: "inline-block",
        "vertical-align": "middle",
      },
    }),
    presetTypography(),
  ],
  transformers: [transformerDirectives(), transformerVariantGroup()],
  // 仅扫描模板与 HTML 文件，避免样式/工具/数据/多语言文件内的属性名与注释被误解析为原子类
  content: {
    pipeline: {
      include: [/\.(vue|html)($|\?)/],
      exclude: [
        /[\\/]node_modules[\\/]/,
        /[\\/]\.git[\\/]/,
        /[?&]type=style/,
        /[\\/]src[\\/](?:utils|api|locales|assets|typings)[\\/]/,
      ],
    },
  },
  // 阻止将代码或注释中的 LRC 时间戳（如 [01:47.20]）误解析为非法数字属性名 CSS 规则
  blocklist: [/^\[\d+:/],
  theme: {
    colors: {
      bg: "var(--background-color)",
      fg: "var(--text-color)",
      card: "var(--card-background-color)",
      cardHover: "var(--link-card-hover-color)",
      search: "var(--search-background-color)",
      searchDropdown: "var(--search-dropdown-background-color)",
      tooltip: "var(--tooltip-background-color)",
      footer: "var(--footer-background-color)",
      footerText: "var(--footer-text-color)",
      playerControl: "var(--player-control-color)",
      musicCard: "var(--music-card-background-color)",
      setBg: "var(--set-background-color)",
    },
    font: {
      sans: '"MiSans VF", "MiSans-Regular", sans-serif',
      pacifico: '"Pacifico-Regular", cursive',
      led: '"UnidreamLED", monospace',
      laolao: '"字魂元气酪酪体", sans-serif',
      ruantang: '"字魂萌趣软糖体", sans-serif',
      miaowu: '"方正喵呜体", sans-serif',
    },
  },
  rules: [],
  shortcuts: {
    "flex-center": "flex items-center justify-center",
    "flex-between": "flex items-center justify-between",
    "glass-card":
      "rounded-[6px] bg-card backdrop-blur-[3px] dark:backdrop-blur-[10px] transition-all duration-300",
  },
});
