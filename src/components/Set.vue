<template>
  <div class="setting">
    <el-collapse class="set-collapse" v-model="activeName" accordion>
      <el-collapse-item :title="$t('components.settings.tabs.personalWallpaper')" name="1">
        <div class="bg-set">
          <el-radio-group
            :model-value="coverType"
            text-color="#ffffff"
            @update:model-value="coverType = Number($event)"
            @change="radioChange"
          >
            <el-radio :value="0" size="large" border>{{
              $t("components.settings.wallpaper.backgrounds.0")
            }}</el-radio>
            <el-radio :value="1" size="large" border>{{
              $t("components.settings.wallpaper.backgrounds.1")
            }}</el-radio>
            <el-radio :value="2" size="large" border>{{
              $t("components.settings.wallpaper.backgrounds.2")
            }}</el-radio>
            <el-radio :value="3" size="large" border>{{
              $t("components.settings.wallpaper.backgrounds.3")
            }}</el-radio>
            <el-radio :value="4" size="large" border>{{
              $t("components.settings.wallpaper.backgrounds.4")
            }}</el-radio>
            <el-radio :value="5" size="large" border>{{
              $t("components.settings.wallpaper.backgrounds.5")
            }}</el-radio>
            <el-radio :value="6" size="large" border>{{
              $t("components.settings.wallpaper.backgrounds.6")
            }}</el-radio>
          </el-radio-group>
        </div>
      </el-collapse-item>
      <el-collapse-item :title="$t('components.settings.tabs.themeSettings')" name="2">
        <div class="item">
          <span class="text">{{ $t("components.settings.theme.text") }}</span><br /><br />
          <el-radio-group
            :model-value="theme"
            size="small"
            text-color="#FFFFFF"
            @update:model-value="
              (val) => {
                if (typeof val === 'string') theme = val as typeof theme;
              }
            "
          >
            <el-radio value="system" border>{{ $t("components.settings.theme.system") }}</el-radio>
            <el-radio value="time" border>{{ $t("components.settings.theme.time") }}</el-radio>
            <el-radio value="bg" border>{{ $t("components.settings.theme.bg") }}</el-radio>
            <el-radio value="light" border>{{ $t("components.settings.theme.light") }}</el-radio>
            <el-radio value="dark" border>{{ $t("components.settings.theme.dark") }}</el-radio>
          </el-radio-group>
        </div>
      </el-collapse-item>
      <el-collapse-item :title="$t('components.settings.tabs.personalization')" name="3">
        <div class="item">
          <span class="text">{{ $t("components.settings.personalization.siteStartShow") }}</span>
          <el-switch
            :model-value="siteStartShow"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="siteStartShow = Boolean($event)"
          />
        </div>
        <div class="item">
          <span class="text">{{ $t("components.settings.personalization.musicClick") }}</span>
          <el-switch
            :model-value="musicClick"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="musicClick = Boolean($event)"
          />
        </div>
        <div class="item">
          <span class="text">{{ $t("components.settings.personalization.seasonalEffects") }}</span>
          <el-switch
            :model-value="seasonalEffects"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="seasonalEffects = Boolean($event)"
          />
        </div>
        <div class="item">
          <span class="text">{{ $t("components.settings.personalization.footerBlur") }}</span>
          <el-switch
            :model-value="footerBlur"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="footerBlur = Boolean($event)"
          />
        </div>
        <div class="item">
          <span class="text">{{
            $t("components.settings.personalization.footerProgressBar")
          }}</span>
          <el-switch
            :model-value="footerProgressBar"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="footerProgressBar = Boolean($event)"
          />
        </div>
      </el-collapse-item>
      <el-collapse-item :title="$t('components.settings.tabs.playerConfig')" name="4">
        <div class="item">
          <span class="text">{{ $t("components.settings.player.autoplay") }}</span>
          <el-switch
            :model-value="playerAutoplay"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="playerAutoplay = Boolean($event)"
          />
        </div>
        <div class="item">
          <span class="text">{{ $t("components.settings.player.randomOrder") }}</span>
          <el-switch
            :model-value="playerOrder"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            active-value="random"
            inactive-value="list"
            @update:model-value="playerOrder = $event === 'random' ? 'random' : 'list'"
          />
        </div>
        <div class="item">
          <span class="text">{{ $t("components.settings.player.loopMode") }}</span>
          <el-radio-group
            :model-value="playerLoop"
            size="small"
            text-color="#FFFFFF"
            @update:model-value="
              (val) => {
                if (val === 'all' || val === 'one' || val === 'none') playerLoop = val;
              }
            "
          >
            <el-radio value="all" border>{{ $t("components.settings.player.loopAll") }}</el-radio>
            <el-radio value="one" border>{{ $t("components.settings.player.loopOne") }}</el-radio>
            <el-radio value="none" border>{{ $t("components.settings.player.loopNone") }}</el-radio>
          </el-radio-group>
        </div>
      </el-collapse-item>
      <el-collapse-item :title="$t('components.settings.tabs.lyricSettings')" name="5">
        <div class="item">
          <span class="text">{{ $t("components.settings.lyric.showFooterLyric") }}</span>
          <el-switch
            :model-value="playerLrcShow"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="playerLrcShow = Boolean($event)"
          />
        </div>
        <div v-if="playerLrcShow" class="item">
          <span class="text" white-space="pre"
            >{{ $t("components.settings.lyric.useAMLL") }}<br />&nbsp;&nbsp;&nbsp;{{
              $t("components.settings.lyric.amllNetworkWarning")
            }}</span
          >
          <el-switch
            :model-value="playerDWRCATDB"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="playerDWRCATDB = Boolean($event)"
          />
        </div>
        <div v-if="playerLrcShow && playerDWRCATDB" class="item">
          <span class="text" white-space="pre">{{
            $t("components.settings.lyric.useAMLLMirror")
          }}</span>
          <el-switch
            :model-value="playerDWRCATDBF"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="playerDWRCATDBF = Boolean($event)"
          />
        </div>
        <div v-if="playerLrcShow" class="item">
          <span class="text">{{ $t("components.settings.lyric.enableDWRC") }}</span>
          <el-switch
            :model-value="playerDWRCShow"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="playerDWRCShow = Boolean($event)"
          />
        </div>
        <div v-if="playerLrcShow && playerDWRCShow" class="item">
          <span class="text">{{ $t("components.settings.lyric.enableDWRCPro") }}</span>
          <el-switch
            :model-value="playerDWRCShowPro"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="playerDWRCShowPro = Boolean($event)"
          />
        </div>
        <div v-if="playerLrcShow && playerDWRCShow" class="item">
          <span class="text">{{ $t("components.settings.lyric.showDwrcDot") }}</span>
          <el-switch
            :model-value="dwrcDot"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="dwrcDot = Boolean($event)"
          />
        </div>
        <div v-if="playerLrcShow && playerDWRCShow" class="item">
          <span class="text">{{ $t("components.settings.lyric.removeMetadata") }}</span>
          <el-switch
            :model-value="playerRMMetadata"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="playerRMMetadata = Boolean($event)"
          />
        </div>
        <div v-if="playerLrcShow && playerDWRCShow" class="item">
          <span class="text">{{ $t("components.settings.lyric.pilfer") }}</span>
          <el-switch
            :model-value="playerDWRCPilfer"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="playerDWRCPilfer = Boolean($event)"
          />
        </div>
        <div v-if="playerLrcShow" class="item">
          <span class="text">{{ $t("components.settings.lyric.translate") }}</span>
          <el-switch
            :model-value="playerTrLrc"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="playerTrLrc = Boolean($event)"
          />
        </div>
        <div v-if="playerLrcShow && playerTrLrc" class="item">
          <span class="text">{{ $t("components.settings.lyric.alignTranslate") }}</span>
          <el-switch
            :model-value="playerTrLrcAlign"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="playerTrLrcAlign = Boolean($event)"
          />
        </div>
        <div v-if="playerLrcShow && playerTrLrc" class="item">
          <span class="text">{{ $t("components.settings.lyric.pruneTranslateBlank") }}</span>
          <el-switch
            :model-value="playerTrLrcPruneBlank"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="playerTrLrcPruneBlank = Boolean($event)"
          />
        </div>
        <div v-if="playerLrcShow && playerDWRCShow && playerDWRCShowPro" class="item">
          <span class="text">{{ $t("components.settings.lyric.interludeYarn") }}</span>
          <el-switch
            :model-value="playerInterludeYarn"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="playerInterludeYarn = Boolean($event)"
          />
        </div>
        <div v-if="playerLrcShow" class="item">
          <span class="text">{{ $t("components.settings.lyric.notesAvoidFooter") }}</span>
          <el-switch
            :model-value="notesAvoidFooter"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="notesAvoidFooter = Boolean($event)"
          />
        </div>
      </el-collapse-item>
      <el-collapse-item :title="$t('components.settings.tabs.voiceSettings')" name="6">
        <div class="item">
          <span class="text">{{ $t("components.settings.voice.enableSwitch") }}</span>
          <el-switch
            :model-value="webSpeech"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="webSpeech = Boolean($event)"
          />
        </div>
        <div v-if="webSpeech" class="item">
          <span class="text">{{ $t("components.settings.voice.announceSongName") }}</span>
          <el-switch
            :model-value="playerSpeechName"
            inline-prompt
            :active-icon="CheckSmall"
            :inactive-icon="CloseSmall"
            @update:model-value="playerSpeechName = Boolean($event)"
          />
        </div>
      </el-collapse-item>
      <el-collapse-item :title="$t('components.settings.tabs.otherSettings')" name="7">
        <div class="text">{{ $t("components.settings.noMoreOptions") }}</div>
      </el-collapse-item>
      <el-collapse-item v-if="setV" :title="$t('components.settings.tabs.devSettings')" name="8">
        <DevSet />
      </el-collapse-item>
    </el-collapse>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import type { CollapseModelValue } from "element-plus";
import { CheckSmall, CloseSmall, SuccessPicture } from "@icon-park/vue-next";
import DevSet from "@/components/DevSet.vue";
import { mainStore } from "@/store";
import { storeToRefs } from "pinia";
import config from "@/../package.json";
import { stopSpeech, SpeechLocal } from "@/utils/speech";

const { t } = useI18n();
const store = mainStore();
const {
  coverType,
  siteStartShow,
  musicClick,
  playerLrcShow,
  footerBlur,
  playerAutoplay,
  playerOrder,
  playerLoop,
  webSpeech,
  playerSpeechName,
  playerTrLrc,
  playerTrLrcAlign,
  playerTrLrcPruneBlank,
  playerInterludeYarn,
  playerDWRCShow,
  playerDWRCShowPro,
  playerDWRCATDB,
  playerDWRCATDBF,
  playerDWRCPilfer,
  playerRMMetadata,
  footerProgressBar,
  seasonalEffects,
  setV,
  theme,
  dwrcDot,
  notesAvoidFooter,
} = storeToRefs(store);

// 默认选中项
const activeName = ref<CollapseModelValue>("0");

// 壁纸切换
const radioChange = () => {
  ElMessage({
    message: t("components.settings.wallpaper.changeSuccess"),
    icon: h(SuccessPicture, {
      theme: "filled",
      fill: "var(--el-message-icon-color)",
    }),
  });
  if (store.webSpeech) {
    stopSpeech();
    SpeechLocal("更换壁纸成功.mp3");
  }
};
</script>

<style lang="scss" scoped>
.setting {
  .text {
    color: var(--text-color);
  }

  .set-collapse {
    border-radius: 8px;
    --el-collapse-content-bg-color: var(--set-coll-background-ck-color);
    border-color: transparent;
    overflow: hidden;

    :deep(.el-collapse-item__header) {
      background-color: var(--set-coll-background-color);
      color: var(--text-color);
      font-size: 15px;
      padding-left: 18px;
      border-color: transparent;
    }

    :deep(.el-collapse-item__wrap) {
      border-color: transparent;

      .el-collapse-item__content {
        padding: 20px;

        .item {
          display: flex;
          align-items: center;
          justify-content: space-between;
          flex-wrap: wrap;
          font-size: 14px;

          .el-switch__core {
            border-color: transparent;
            background-color: var(--set-radio-bg-ck-color);
          }

          .el-radio-group {
            .el-radio {
              margin: 2px 10px 2px 0;
              border-radius: 5px;

              &:last-child {
                margin-right: 0;
              }
            }
          }
        }

        .el-radio-group {
          justify-content: space-between;

          .el-radio {
            margin: 10px 16px;
            background: var(--set-radio-bg-color);
            border: 2px solid transparent;
            border-radius: 8px;

            .el-radio__label {
              color: var(--text-color);
            }

            .el-radio__inner {
              background: var(--set-radio-bg-color) !important;
              border: 2px solid var(--set-radio-border-color) !important;
            }

            &.is-checked {
              background: var(--set-radio-bg-color) !important;
              border: 2px solid var(--set-radio-border-color) !important;
            }

            .is-checked {
              .el-radio__inner {
                background-color: var(--set-radio-bg-ck-color) !important;
                border-color: var(--set-radio-border-ck-color) !important;
              }

              & + .el-radio__label {
                color: var(--text-color) !important;
              }
            }
          }
        }
      }
    }
  }
}
</style>
