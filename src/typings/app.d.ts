export type LocaleKey = "zh-CN" | "en-US" | "ja-JP";

export interface CurrentTime {
  year: number;
  month: number | string;
  day: number | string;
  weekday: string;
  hour: number | string;
  minute: number | string;
  second: number | string;
}

export interface TimeCapsuleItem {
  name: string;
  total: number;
  passed: number;
  remaining: number;
  percentage: string;
}

export interface TimeCapsuleData {
  day: TimeCapsuleItem;
  week: TimeCapsuleItem;
  month: TimeCapsuleItem;
  year: TimeCapsuleItem;
}

export interface SearchEngine {
  name: string;
  key: string;
  url: string;
  icon: string;
}

export type SiteIconKey =
  | "Blog"
  | "Cloud"
  | "CompactDisc"
  | "Compass"
  | "Book"
  | "Fire"
  | "LaptopCode"
  | "Google"
  | "WikipediaW"
  | "Youtube"
  | "DeviceTv"
  | "Api"
  | "LibraryMusicSharp"
  | "IosBasketball"
  | "VideogameAssetFilled"
  | "GameController"
  | "StarLineHorizontal324Filled"
  | "DrawFilled";

export interface SiteLink<TIcon = SiteIconKey> {
  icon: TIcon;
  name: string;
  name_en?: string;
  link: string;
}

export interface SocialLink {
  name: string;
  name_en?: string;
  icon: string;
  tip: string;
  tip_en?: string;
  url: string;
}
