// src/components/SetupView.tsx
"use client";

import React from "react";
import {
  buildSetupFromSeed,
  defaultAdvancedTileRules,
  type BuildSetupInput,
} from "@/gaia/setup/buildSetup";
import {
  SETUP_HISTORY_CAP,
  countSetupsByCondition,
  deleteSavedSetup,
  deleteSetupsByCondition,
  listSavedSetups,
  recordSetup,
  setSetupPinned,
  setSetupUsed,
  setupConditionKey,
  setupHistoryId,
  type SavedSetup,
} from "@/lib/setupHistory";
import ConditionProfilesPanel from "@/components/ConditionProfilesPanel";
import {
  conditionKeyOf,
  deleteConditionProfile,
  listConditionProfiles,
  upsertConditionProfile,
  type ConditionProfile,
} from "@/lib/conditionProfiles";
import { STORE_SETUP_PROFILES, isDbUpgradeBlocked, stableStringify } from "@/app/board/persistence";
import { DEFAULT_SETUP_WEIGHTS, isDefaultWeights, type SetupWeights } from "@/gaia/eval/setupWeights";
import { copyText, decodeSetupToken, setupShareUrl } from "@/lib/setupShare";
import GlobalBar from "@/components/GlobalBar";
import ConditionBar from "@/components/ConditionBar";
import {
  bindSetupToActiveProfile,
  DEFAULT_PROFILE_NAME,
  updateSearchProfile,
  useSearchProfiles,
  type SearchProfileSetup,
} from "@/lib/searchProfiles";
import FactionEvalPanel, {
  factionHomeBg,
  SetupWeightInputs,
  useSetupWeights,
  type SetupMarkRequest,
} from "@/components/FactionEvalPanel";
import {
  scoreSetupFactions,
  topFactions,
  SETUP_FACTION_PREF_W,
  type FactionPref,
} from "@/gaia/eval/factionEval";
import { runSetupSearch, type SetupSearchRunMode } from "@/lib/setupSearchRunner";
import { factionsForMode, type FactionDef, type FactionId } from "@/gaia/eval/factionWeights";
import {
  clearRanking,
  deleteRankingByCondition,
  deleteRankingBySeed,
  listRanking,
  mergeRanking,
  scoreOf,
  SETUP_RANKING_CAP,
  type ScoredSetup,
} from "@/lib/setupRanking";
import { PageBody, SectionTitle, T, TwoCol, useIsNarrow } from "@/components/ui/layout";
import {
  readSharedExpansion,
  readSharedPlayers,
  resetStaleEvalScaleStorage,
  writeSharedExpansion,
  writeSharedPlayers,
  type Expansion,
} from "@/lib/sharedSettings";
import { useSharedTopK } from "@/lib/useSharedTopK";
import { templateLabel } from "@/gaia/templates/baseVariants";
import { SETUP_CATALOG } from "@/gaia/setup/data";
import { countTileRules, hasRule, sanitizeTileRules, setTileRule, tileRulesForMode, type TileRuleMode, type TileRules } from "@/gaia/setup/tileRules";
import {
  RESEARCH_TRACK_IDS,
  SHIP_LABEL,
  type PlanetColorKey,
  type ResearchTrackId,
  type SetupMode,
  type SetupResult,
} from "@/gaia/setup/types";

type Lang = "ja" | "en";

// Muaked/Tinkerroid satellite colors: swatch + label per base planet color.
// Swatches mirror the map side's palette (BreakdownTable PLANET_INPUT_BG); a
// darker ink keeps light swatches (white/yellow) readable.
const PLANET_COLOR_STYLE: Record<PlanetColorKey, { bg: string; ja: string; en: string }> = {
  BLACK: { bg: "#adadad", ja: "黒", en: "Black" },
  BLUE: { bg: "#cfe8ff", ja: "青", en: "Blue" },
  BROWN: { bg: "#e7d3b1", ja: "茶", en: "Brown" },
  ORANGE: { bg: "#ffe0b2", ja: "橙", en: "Orange" },
  RED: { bg: "#ffd2d2", ja: "赤", en: "Red" },
  WHITE: { bg: "#ffffff", ja: "白", en: "White" },
  YELLOW: { bg: "#fff9c4", ja: "黄", en: "Yellow" },
};

/**
 * 一括探索（2026-07-31）。いまの条件で大量に生成して基準の良い順に並べる。
 * 基準はマップ非依存のものだけ（マップ依存の逆優位・優位は Pair の担当）。
 */
const BULK_CRITERIA = ["topBalance", "neutralBalance"] as const;
type BulkCriterion = (typeof BULK_CRITERIA)[number];
/** 条件×基準ごとに保存・表示する件数（setupRanking の保存上限と揃える）。 */
const BULK_TOP_N = SETUP_RANKING_CAP;
// 1 チャンク（250 件）の分割は src/lib/setupSearchCore.ts（ワーカーとメインスレッドの fallback で共通。2026-10-16）。
// 既定 5000（2026-10-17 ユーザー確認。0.25ms/件 なので 5000 件 ≒ 0.6 秒）。上限 20000。
const BULK_TRIALS_MAX = 20000;
const BULK_TRIALS_DEFAULT = 5000;

// Research track display names (labels only; ids are the source of truth).
const TRACK_LABEL: Record<ResearchTrackId, { ja: string; en: string }> = {
  terra: { ja: "テラフォーミング", en: "Terraforming" },
  nav: { ja: "航行", en: "Navigation" },
  ai: { ja: "人工知能", en: "Artificial Intelligence" },
  gaia: { ja: "ガイアプロジェクト", en: "Gaia Project" },
  eco: { ja: "経済", en: "Economy" },
  sci: { ja: "科学", en: "Science" },
};


const UI = {
  ja: {
    title: "セットアップ（研究/ブースター/得点）",
    searchConds: "検索条件",
    setupArea: "セットアップ",
    satellites: "衛星駒の順（モウェイド人／ティンカーロイド）",
    satellitesNote: "惑星改造ボードの7スペースに置く色順（番号順）。勢力選択とは独立。",
    seed: "シード",
    randomSeed: "ランダム",
    players: "人数",
    roll: "生成",
    modeBase: "基本版",
    modeLF: "Lost Fleet",
    extFaceModeLabel: "拡張部の面",
    extFaceAuto: "自動（人数で固定）",
    extFaceRandom: "ランダム",
    econFaceModeLabel: "経済調整タイル",
    econFaceRandom: "ランダム",
    ruleOff: "設定なし",
    ruleAvoid: "回避",
    ruleForce: "強制",
    ruleForceRandom: "強制：ランダム",
    ruleAllow: "許容",
    fedTag: "同盟タイル",
    econTag: "調整タイル",
    econFaceA: "面A（Lv3:鉱1クレ2パワー3／Lv4:鉱2クレ2パワー2）",
    econFaceB: "面B（Lv3:鉱1クレ3VP1／Lv4:鉱2クレ4VP1）",
    scoringExtension: "得点ボード拡張部",
    extensionAdv: "追加の上級技術",
    extensionFaceLabel: "面",
    faceVp25: "25勝利点面",
    faceShuttle: "探査シャトル面",
    econFace: "経済研究エリア調整タイル（ランダム面）",
    faceA: "面A",
    faceB: "面B",
    ships: "失われた艦隊の宇宙船",
    shipTechLabel: "基本技術",
    goldFed: "金枠同盟",
    artifactsLabel: "アーティファクト（トワイライト）",
    researchTracks: "研究トラック",
    layoutLabel: "レイアウト",
    layoutScroll: "横スクロール",
    layoutFit: "画面幅に収める",
    advanced: "上級",
    standard: "標準",
    freeStandard: "標準タイル（フリー枠）",
    boosters: "ラウンドブースター",
    available: "使用",
    unused: "未使用",
    roundScoring: "ラウンド得点",
    finalScoring: "最終得点計算",
    federationLv5: "同盟タイル（惑星改造 研究レベル5）",
    round: "R",
    savedList: "保存リスト",
    savedListNote: `生成ごとに自動記録。ピン留め→新しい順。未ピン・未使用は${SETUP_HISTORY_CAP}件まで`,
    savedViewActive: "一覧",
    savedViewUsed: "使用済み",
    savedEmpty: "まだ記録がありません（「ランダム」を押すと自動で追加されます）",
    savedEmptyUsed: "使用済みはありません",
    recordCurrent: "この内容を記録",
    bulkTitle: "検索",
    bulkNote: `いまの条件で大量に生成して基準の良い順に上位${BULK_TOP_N}件を候補に残す。次の検索は前回の上位とマージする`,
    bulkTrials: "件数",
    bulkCriterion: "基準",
    bulkRun: "検索",
    bulkStop: "停止",
    bulkClear: "消去",
    bulkEmpty: "まだ候補がありません（「検索」で探す。表示中の配置は「この内容を記録」で足せる）",
    bulkResultHead: "上位",
    bulkScore: "基準値",
    bulkTopFactions: "強い種族",
    bulkRecord: "保存",
    bulkRecorded: "保存済み",
    candidatesTitle: "候補",
    candidatesNote: `検索の上位と保存したセットアップを 1 つの表に。ピン留めが先、次に基準値の順。保存の未ピン・未使用は${SETUP_HISTORY_CAP}件まで`,
    tabCandidates: "候補",
    tabDetail: "詳細",
    tabConditions: "条件",
    detailTitle: "詳細",
    tileRulesHint: "タイルの固定・除外・候補は盤面のタイルをクリックして指定する",
    searchPath: "経路",
    critTopBalance: "上位バランス（人数+2種族が拮抗）",
    critNeutralBalance: "全体バランス（全種族が拮抗）",
    pin: "ピン留め",
    unpin: "ピン解除",
    markUsed: "使用済み",
    unmarkUsed: "使用済み解除",
    deleteRow: "削除",
    restoreHint: "クリックで表示",
    currentBadge: "表示中",
    warnDistForceDup: "「基本到達距離＋1」の強制は1隻のみ適用されます（先頭の船が優先）",
    warnDistAvoidAll: "3人以上では3隻すべての回避は満たせません（満たせない分は無視）",
    shareRow: "共有",
    shareCopied: "コピーしました",
    pickNotePositional: "この枠に入れるタイルを指定します（固定は1枚）",
    pickNoteMembership: "この枠は順不同です。固定＝必ず場に出す",
    pickClear: "この枠の指定を全部消す",
    pickClose: "閉じる",
    modeDefault: "指定なし",
    modeFix: "固定",
    modeInclude: "含む",
    modeCandidate: "候補",
    modeExclude: "除外",
  },
  en: {
    title: "Setup (research / boosters / scoring)",
    searchConds: "Search conditions",
    setupArea: "Setup",
    satellites: "Satellite order (Muaked / Tinkerroid)",
    satellitesNote: "Color order for the 7 planet-transform board spaces (by number). Independent of faction choice.",
    seed: "Seed",
    randomSeed: "Random",
    players: "Players",
    roll: "Roll",
    modeBase: "Base game",
    modeLF: "Lost Fleet",
    extFaceModeLabel: "Extension face",
    extFaceAuto: "Auto (by player count)",
    extFaceRandom: "Random",
    econFaceModeLabel: "Econ adjustment tile",
    econFaceRandom: "Random",
    ruleOff: "Off",
    ruleAvoid: "Avoid",
    ruleForce: "Force",
    ruleForceRandom: "Force: random",
    ruleAllow: "Allow",
    fedTag: "Federation",
    econTag: "Econ tile",
    econFaceA: "Face A (L3: 1o 2c 3pw / L4: 2o 2c 2pw)",
    econFaceB: "Face B (L3: 1o 3c 1VP / L4: 2o 4c 1VP)",
    scoringExtension: "Scoring board extension",
    extensionAdv: "Extra advanced tech",
    extensionFaceLabel: "Face",
    faceVp25: "25 VP face",
    faceShuttle: "Explorer shuttle face",
    econFace: "Economy adjustment tile (random face)",
    faceA: "Face A",
    faceB: "Face B",
    ships: "Lost Fleet ships",
    shipTechLabel: "Standard tech",
    goldFed: "Gold federation",
    artifactsLabel: "Artifacts (Twilight)",
    researchTracks: "Research tracks",
    layoutLabel: "Layout",
    layoutScroll: "Scroll",
    layoutFit: "Fit width",
    advanced: "Adv",
    standard: "Std",
    freeStandard: "Standard tiles (free row)",
    boosters: "Round boosters",
    available: "Available",
    unused: "Unused",
    roundScoring: "Round scoring",
    finalScoring: "Final scoring",
    federationLv5: "Federation tile (Terraforming level 5)",
    round: "R",
    savedList: "Saved setups",
    savedListNote: `Auto-recorded per roll. Pinned first, then newest. Unpinned/unused capped at ${SETUP_HISTORY_CAP}`,
    savedViewActive: "List",
    savedViewUsed: "Used",
    savedEmpty: "Nothing recorded yet (press Random to add)",
    savedEmptyUsed: "No used entries",
    recordCurrent: "Record current",
    bulkTitle: "Search",
    bulkNote: `Generates many setups under the current conditions and keeps the best ${BULK_TOP_N} as candidates; the next search merges with them`,
    bulkTrials: "Trials",
    bulkCriterion: "Criterion",
    bulkRun: "Search",
    bulkStop: "Stop",
    bulkClear: "Clear",
    bulkEmpty: "No candidates yet (run a search; \"Record this\" adds the displayed layout)",
    bulkResultHead: "Top",
    bulkScore: "Score",
    bulkTopFactions: "Strong factions",
    bulkRecord: "Save",
    bulkRecorded: "Saved",
    candidatesTitle: "Candidates",
    candidatesNote: `Search results and saved setups in one table. Pinned first, then by score. Unpinned/unused saved rows capped at ${SETUP_HISTORY_CAP}`,
    tabCandidates: "Candidates",
    tabDetail: "Detail",
    tabConditions: "Conditions",
    detailTitle: "Detail",
    tileRulesHint: "Fix / exclude / shortlist tiles by clicking them on the board",
    searchPath: "path",
    critTopBalance: "Top balance (players+2 factions close)",
    critNeutralBalance: "Overall balance (all factions close)",
    pin: "Pin",
    unpin: "Unpin",
    markUsed: "Mark used",
    unmarkUsed: "Unmark used",
    deleteRow: "Delete",
    restoreHint: "Click to view",
    currentBadge: "Shown",
    warnDistForceDup: "Only one ship can force \"Base range +1\" (first ship wins)",
    warnDistAvoidAll: "With 3+ players, avoiding it on all three ships cannot be satisfied (unmet ones are ignored)",
    shareRow: "Share",
    shareCopied: "Copied",
    pickNotePositional: "Constrain which tile lands in this slot (one pin)",
    pickNoteMembership: "This slot is unordered. Pin = always in play",
    pickClear: "Clear this slot",
    pickClose: "Close",
    modeDefault: "Any",
    modeFix: "Pin",
    modeInclude: "Include",
    modeCandidate: "Candidate",
    modeExclude: "Exclude",
  },
} as const;

// id -> tile lookups for label rendering.
const BY_ID = new Map<string, { label: string; labelEn: string; effect?: string; effectEn?: string }>();
for (const group of [
  SETUP_CATALOG.standardTech,
  SETUP_CATALOG.advancedTech,
  SETUP_CATALOG.boosters,
  SETUP_CATALOG.roundScoring,
  SETUP_CATALOG.finalScoring,
  SETUP_CATALOG.federations,
  SETUP_CATALOG.boostersLF,
  SETUP_CATALOG.roundScoringLF,
  SETUP_CATALOG.advancedTechLF,
  SETUP_CATALOG.standardTechLF,
  SETUP_CATALOG.finalScoringLF,
  SETUP_CATALOG.federationsGold,
  SETUP_CATALOG.artifacts,
]) {
  for (const t of group) BY_ID.set(t.id, t);
}

function labelOf(id: string, lang: Lang): string {
  const t = BY_ID.get(id);
  if (!t) return id;
  return lang === "ja" ? t.label : t.labelEn;
}
function effectOf(id: string, lang: Lang): string | undefined {
  const t = BY_ID.get(id);
  if (!t) return undefined;
  return lang === "ja" ? t.effect : t.effectEn;
}

/**
 * タイルを「似た挙動」でまとめるための並び順（2026-07-30 要望）。
 * カタログの配列そのものは触らない —— 配列順はシャッフルの入力なので、
 * 並べ替えると同じシードの出目が全部変わってしまう。表示だけを並べ替える。
 *
 * 判定はラベル（「収入：」「即時：」など規則的に付いている）を主、
 * 無い場合は効果文のキーワードで補う。
 */
// 並び順: 収入 → 即時獲得 → アクション → パス時 → 条件トリガー → 順位 → その他
function behaviorGroupIndex(tileId: string): number {
  const t = BY_ID.get(tileId);
  const label = (t?.label ?? "").replace(/^(金枠同盟|同盟)：/, "");
  const text = `${label} ${t?.effect ?? ""}`;
  if (/^収入/.test(label) || /各収入フェイズ/.test(text)) return 0;
  if (/^(即時|取得時)/.test(label) || /このタイルを取ったとき|即座に/.test(text)) return 1;
  if (/^アクション/.test(label) || /ラウンドごとに1回/.test(text)) return 2;
  if (/^パス時/.test(label) || /パスしたとき/.test(text)) return 3;
  if (/たび/.test(text)) return 4;
  if (/最大|最低/.test(label)) return 5;
  return 6;
}

/** 挙動グループ順に並べ替える（同グループ内はカタログ順で安定）。 */
function sortTilesByBehavior(ids: string[]): string[] {
  return ids
    .map((id, i) => ({ id, i, g: behaviorGroupIndex(id) }))
    .sort((a, b) => a.g - b.g || a.i - b.i)
    .map((x) => x.id);
}

function randomSeedString(): string {
  return Math.floor(Math.random() * 2147483647 + 1).toString();
}

// ----- 一括探索のランキング表示（2026-07-31）-----
const bulkTh: React.CSSProperties = {
  border: "1px solid #eee",
  padding: "3px 6px",
  background: "#f7f7f7",
  fontWeight: 700,
  whiteSpace: "nowrap",
};
const bulkTd: React.CSSProperties = { border: "1px solid #eee", padding: "3px 6px" };


/**
 * Ids whose physical tile is replaced by a Lost Fleet revision (the
 * planet-type symbol now includes the new planet kinds). The catalog keeps
 * one id per tile; only the image swaps to <id>_LF.png in LF mode.
 */
const LF_REVISED_IDS = new Set(["TS2", "AT15", "FS03"]);

/**
 * タイル1枚ぶんの枠幅（2026-07-31）。TileImage の maxWidth 110 に
 * TileCellView の padding(8+8) と border(1+1) を足した実寸。
 * 研究トラックの列幅と船カードの幅をこれに合わせて、余白いっぱいに
 * 引き伸ばさないようにする。
 */
const TILE_COL_W = 128;
/**
 * 船カードの中身の幅。box-sizing は content-box なので、カード自身の
 * padding(8+8) と border(1+1) は width に含めず外側に付く（外形は 146px）。
 */
const SHIP_CARD_W = TILE_COL_W;

/**
 * Tile image (public/setup-tiles/<imageId>.png). Falls back to nothing when
 * the id has no image, leaving the text caption to carry the cell.
 */
function TileImage({ imageId, alt }: { imageId: string; alt: string }) {
  const [failed, setFailed] = React.useState(false);
  if (failed) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/setup-tiles/${imageId}.png`}
      alt={alt}
      onError={() => setFailed(true)}
      // alignSelf: flex 親の align-items:stretch で横に引き伸ばされて縦横比が
      // 崩れるのを防ぐ（経済調整タイル 212x349 が横長に見えていた不具合）
      // maxWidth / maxHeight の変数は研究トラックの "fit" レイアウトだけが流す
      // （既定は 110px。fit では縮小率に合わせて高さも縮む。2026-09-20）
      style={{ maxWidth: "var(--setup-tile-max, 110px)", maxHeight: "var(--setup-tile-max-h, 110px)", width: "auto", height: "auto", display: "block", borderRadius: 4, alignSelf: "flex-start" }}
    />
  );
}

/**
 * タイル1枚のセル。説明文・IDは表示せず（ユーザー要望 2026-07-23）、
 * title 属性のネイティブツールチップでホバー時のみ「ID ラベル — 効果」を出す。
 * 画像が無い ID のみテキストにフォールバックする。
 * 枠は fit-content で画像幅にぴったり合わせる（横幅を取りすぎない、2026-07-23）。
 * full=true は原寸表示（ブースター・最終得点。縮小させない）。
 */
function TileCellView({
  id,
  tag,
  lang,
  lf,
  full,
  mark,
  onPick,
  pinned,
  unmet,
  pickLabel,
}: {
  id: string;
  tag?: string;
  lang: Lang;
  lf: boolean;
  full?: boolean;
  /** 光らせる色（未指定なら光らせない）。要素自体を縁取るのでレイアウト非依存。 */
  mark?: string;
  /** クリックでそのスロットの指定パネルを開く */
  onPick?: () => void;
  /** そのスロットに指定が入っているか（バッジ表示用） */
  pinned?: boolean;
  /** 指定が他の枠の指定と両立せず、満たせなかった（バッジを赤にする。2026-12-10） */
  unmet?: boolean;
  pickLabel?: string;
}) {
  const [failed, setFailed] = React.useState(false);
  const label = labelOf(id, lang);
  const effect = effectOf(id, lang);
  const tooltip = `${id} ${label}${effect ? ` — ${effect}` : ""}`;
  const imageId = lf && LF_REVISED_IDS.has(id) ? `${id}_LF` : id;
  return (
    <div
      title={onPick ? `${tooltip}
${pickLabel ?? ""}` : tooltip}
      data-tile-id={id}
      onClick={onPick}
      className={mark ? "setup-tile-marked" : undefined}
      style={{
        cursor: onPick ? "pointer" : undefined,
        border: mark ? `2px solid ${mark}` : pinned ? "1px solid #8fc79f" : "1px solid #ddd",
        borderRadius: 8,
        // 余白は 6px 8px。光らせる枠は border が 2px になるぶん 1px 減らして外形を揃える。
        // 変数は研究トラックの "fit" レイアウトだけが流す（縮小率に合わせた値。2026-09-20）。
        padding: mark
          ? "calc(var(--setup-tile-pad-y, 6px) - 1px) calc(var(--setup-tile-pad-x, 8px) - 1px)"
          : "var(--setup-tile-pad-y, 6px) var(--setup-tile-pad-x, 8px)",
        fontSize: 12,
        // 指定のある枠はひと目で分かるように背景を変える（2026-07-30 要望）
        background: pinned ? "#e7f6ea" : "#fafafa",
        minWidth: 0,
        // 変数は研究トラックの "fit" レイアウトだけが 100% を流す（既定は fit-content）。
        // padding を幅に含めないと、100% のときに列から余白ぶんはみ出す
        // （既定の fit-content では中身に合わせるので見た目は変わらない。2026-08-02）
        width: "var(--setup-tile-w, fit-content)",
        boxSizing: "border-box",
        // 「指定」バッジを画像へ重ねるための基準（2026-08-02）
        position: "relative",
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 4,
        ...(mark ? { boxShadow: `0 0 0 3px ${mark}55`, outline: "none" } : {}),
      }}
    >
      {tag ? (
        <span style={{ fontSize: 11, opacity: 0.7, display: "flex", gap: 4, alignItems: "center" }}>{tag}</span>
      ) : null}
      {/* 「指定」バッジは画像の右上へ重ねる（2026-08-02 確定）。ラベル行に並べていた
          ころは指定のある枠だけ 16px 高くなり、研究トラックの段がそろわなかった。
          目印としての背景色（#e7f6ea）と緑の枠線はそのまま残してある。
          見た目は .setup-pin-badge（SetupView の <style>）にある —— 狭い画面で
          文字を消して丸にするのに @media が要るため、インラインにできない。 */}
      {pinned ? (
        <span
          className={unmet ? "setup-pin-badge setup-pin-unmet" : "setup-pin-badge"}
          title={unmet ? (lang === "ja" ? "指定どおりにできません（他の枠と取り合う、または候補が足りない）" : "Rule can't be satisfied (conflicts with another slot or too few candidates)") : pickLabel}
        >
          指定
        </span>
      ) : null}
      {!failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/setup-tiles/${imageId}.png`}
          alt={id}
          onError={() => setFailed(true)}
          style={{
            ...(full ? {} : { maxWidth: "var(--setup-tile-max, 110px)", maxHeight: "var(--setup-tile-max-h, 110px)" }),
            width: "auto",
            height: "auto",
            display: "block",
            borderRadius: 4,
            alignSelf: "flex-start",
          }}
        />
      ) : (
        <div>
          <span style={{ fontFamily: "monospace", opacity: 0.7, marginRight: 6 }}>{id}</span>
          {label}
        </div>
      )}
    </div>
  );
}

// 既定はランダム。"auto"（人数依存）は面ピッカー導入時に廃止（2026-07-30）。
type ExtFaceMode = "random" | "vp25" | "shuttle";
type EconFaceMode = "random" | "A" | "B";

/**
 * 研究トラックの並べ方（2026-08-02 要望）。
 *
 * - "scroll" … 列幅を TILE_COL_W(128px) に固定して横スクロール（従来）。
 *   タイルは大きいままだが、Android（幅393px）では2列ずつしか見えず、
 *   6トラックを見比べるのに何度もスワイプが要る。
 * - "fit"    … 6列を画面幅へ収める。縮小率（画面幅 ÷ 808px。808 = 128×6 + 列間 8×5）に
 *   合わせて列幅・列間・枠の余白・画像の高さを**一緒に**縮める（研究トラック全体を
 *   その率でズームアウトしたのと同じ見え方）。広い画面では 128px で止まる。
 *   2026-08-02 の初版は列幅だけ縮めて余白は 8px のままだったので、412px の画面では
 *   画像が 39px しか取れなかった（2026-09-20 Android 実機の指摘。いまは 51px）。
 *
 * **既定は "scroll"（従来のまま）**。切り替えは研究トラックの見出し横のボタンで、
 * 選択は localStorage（LS.layout）に持つ＝いつでも元に戻せる。
 * 幅は CSS だけで決める（JS で画面幅を測らない）ので、SSR とのちらつきが出ない。
 * 縮小率は container query 単位（cqw）で出す —— 寸法は SetupView の <style> にある
 * `.setup-tracks-fit` の CSS 変数。cqw が無い古いブラウザでは 2026-08-02 の初版
 * （列幅だけ縮める）に落ちる。
 */
type SetupLayout = "scroll" | "fit";


// Setup-only settings persisted across visits (the seed is deliberately NOT
// remembered, same as the map page's fixed-seed field). Players and expansion
// live in the shared keys (src/lib/sharedSettings.ts) used by both tabs.
const LS = {
  extFace: "gaia_setup_extface",
  econFace: "gaia_setup_econface",
  tileRules: "gaia_setup_tilerules",
  bulkTrials: "gaia_setup_bulk_trials",
  bulkCriterion: "gaia_setup_bulk_criterion",
  layout: "gaia_setup_layout",
  /** 狭い幅の左ペインのタブ（候補 / 詳細 / 条件。Map の gaia_board_narrow_tab と同型。2026-10-16） */
  narrowTab: "gaia_setup_narrow_tab",
} as const;

function lsGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function lsSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

// タブ遷移時の「デフォルト→復元」ちらつきを消すため、復元は paint 前に走る
// layout effect で行う（SSRでは useEffect にフォールバック）。2026-07-24。
const useIsoLayoutEffect = typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect;

// --- 縮小セットアップ盤面（Pair の詳細用・読み取り専用）。2026-07-24 ---
function SmallTile({ id, lang, lf, size }: { id: string; lang: Lang; lf: boolean; size: number }) {
  const [failed, setFailed] = React.useState(false);
  if (!id) return null;
  const imageId = lf && LF_REVISED_IDS.has(id) ? `${id}_LF` : id;
  const label = labelOf(id, lang);
  const effect = effectOf(id, lang);
  const tooltip = `${id} ${label}${effect ? ` — ${effect}` : ""}`;
  if (failed) {
    return (
      <span title={tooltip} style={{ fontSize: 9, border: "1px solid #ddd", borderRadius: 3, padding: "1px 3px", background: "#fafafa" }}>
        {id}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/setup-tiles/${imageId}.png`}
      alt={id}
      title={tooltip}
      onError={() => setFailed(true)}
      style={{ maxWidth: size, maxHeight: size, width: "auto", height: "auto", display: "block", borderRadius: 3 }}
    />
  );
}

/** SetupResult を小さなタイル画像でコンパクトに描画する読み取り専用ボード。 */
export function SetupBoard({ result, lang, compact }: { result: SetupResult; lang: Lang; compact?: boolean }) {
  const t = UI[lang];
  const lf = result.mode === "lostFleet";
  const size = compact ? 54 : 96;
  const row: React.CSSProperties = { display: "flex", flexWrap: "wrap", gap: 4, alignItems: "flex-start" };
  const head: React.CSSProperties = { fontSize: 10, fontWeight: 700, opacity: 0.6, marginBottom: 2 };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 11 }}>
      {/* 研究トラック（各列: 上=Fed Lv5(terra) / 上級 / 標準） */}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "flex-start" }}>
        {RESEARCH_TRACK_IDS.map((track) => (
          <div key={track} style={{ display: "flex", flexDirection: "column", gap: 2, alignItems: "center" }}>
            <div style={{ fontSize: 9, opacity: 0.6 }}>{lang === "ja" ? TRACK_LABEL[track].ja : TRACK_LABEL[track].en}</div>
            {track === "terra" ? <SmallTile id={result.federationLv5} lang={lang} lf={lf} size={size} /> : null}
            <SmallTile id={result.advancedTech.byTrack[track]} lang={lang} lf={lf} size={size} />
            <SmallTile id={result.standardTech.byTrack[track]} lang={lang} lf={lf} size={size} />
          </div>
        ))}
      </div>

      {result.standardTech.free && result.standardTech.free.length > 0 ? (
        <div>
          <div style={head}>{t.freeStandard}</div>
          <div style={row}>{result.standardTech.free.map((id, i) => <SmallTile key={`f${i}`} id={id} lang={lang} lf={lf} size={size} />)}</div>
        </div>
      ) : null}

      <div>
        <div style={head}>{t.roundScoring}</div>
        <div style={row}>{result.roundScoring.map((id, i) => <SmallTile key={`r${i}`} id={id} lang={lang} lf={lf} size={size} />)}</div>
      </div>

      <div>
        <div style={head}>{t.finalScoring}</div>
        <div style={row}>{result.finalScoring.map((id, i) => <SmallTile key={`fs${i}`} id={id} lang={lang} lf={lf} size={size} />)}</div>
      </div>

      {lf && result.advancedTech.extension ? (
        <div>
          <div style={head}>{t.scoringExtension}</div>
          <div style={row}>
            <SmallTile id={result.advancedTech.extension} lang={lang} lf={lf} size={size} />
          </div>
        </div>
      ) : null}

      {lf && result.ships ? (
        <div>
          <div style={head}>{t.ships}</div>
          {/* 船ごとに縦へまとめる（Setup 本体の船カードと同じ「金枠同盟 → 基本技術」の順）。
              以前は全部を1行に流していたので、どのタイルがどの船のものか分からなかった。 */}
          <div style={row}>
            {result.ships.map((ship) => (
              <div key={ship} style={{ display: "flex", flexDirection: "column", gap: 2, alignItems: "center" }}>
                <div style={{ fontSize: 9, opacity: 0.6 }}>{lang === "ja" ? SHIP_LABEL[ship].ja : SHIP_LABEL[ship].en}</div>
                {result.goldFederations?.[ship] ? <SmallTile id={result.goldFederations[ship]!} lang={lang} lf={lf} size={size} /> : null}
                {result.shipTech?.[ship] ? <SmallTile id={result.shipTech[ship]!} lang={lang} lf={lf} size={size} /> : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {lf && result.artifacts && result.artifacts.length > 0 ? (
        <div>
          <div style={head}>{t.artifactsLabel}</div>
          <div style={row}>{result.artifacts.map((id, i) => <SmallTile key={`a${i}`} id={id} lang={lang} lf={lf} size={size} />)}</div>
        </div>
      ) : null}

      <div>
        <div style={head}>{t.boosters}</div>
        <div style={row}>{result.boosters.available.map((id, i) => <SmallTile key={`b${i}`} id={id} lang={lang} lf={lf} size={size} />)}</div>
      </div>
    </div>
  );
}

export default function SetupView() {
  const [lang, setLang] = React.useState<Lang>("ja");
  const [seed, setSeed] = React.useState<string>("1");
  const [players, setPlayers] = React.useState<number>(4);
  const [mode, setMode] = React.useState<SetupMode>("base");
  const [extFaceMode, setExtFaceMode] = React.useState<ExtFaceMode>("random");
  const [econFaceMode, setEconFaceMode] = React.useState<EconFaceMode>("random");
  // 全スロット共通のタイル指定（固定/除外/候補）。2026-07-30。
  // 既定は「上級技術のキュレーション済み除外」入り（2026-07-30 ユーザー確定）。
  const [tileRules, setTileRules] = React.useState<TileRules>(() => defaultAdvancedTileRules());
  // 研究トラックの並べ方（SetupLayout 参照）。既定は従来どおり横スクロール。
  const [layout, setLayout] = React.useState<SetupLayout>("scroll");
  // ----- 一括探索（2026-07-31）-----
  //
  // Map の検索と同じ体験（大量生成 → 上位をランキング）。Map は評価が重いので
  // ワーカーへ出しているが、こちらは 0.25ms/件 と軽いので、UI を止めないための
  // チャンク分割だけで足りる（250件ごとに setTimeout で明け渡す）。
  //
  // チャンクごとの上位N件を集めて最後にN件へ絞る。基準値は1件だけで決まる
  // （他の候補に依存しない）ので、この畳み込みで全体の上位Nと一致する
  // （factionEval.test.ts で固定）。
  // 復元effect（下の useIsoLayoutEffect）から触るので、宣言はそれより前に置く。
  const [bulkTrials, setBulkTrials] = React.useState<number>(BULK_TRIALS_DEFAULT);
  const [bulkCriterion, setBulkCriterion] = React.useState<BulkCriterion>("topBalance");
  const [bulkRows, setBulkRows] = React.useState<ScoredSetup[]>([]);
  const [bulkBusy, setBulkBusy] = React.useState(false);
  const [bulkDone, setBulkDone] = React.useState(0);
  const [bulkTotal, setBulkTotal] = React.useState(0);
  /** 検索の経路（[worker] / [worker-nosab] / [main]。Map と同じ診断表示。2026-10-16） */
  const [bulkMode, setBulkMode] = React.useState<SetupSearchRunMode | null>(null);
  /** 走っている検索を止める関数（ランナーから受け取る。停止ボタン／条件変更）。 */
  const bulkStopFnRef = React.useRef<(() => void) | null>(null);
  /**
   * 狭い幅の左ペインのタブ（候補 / 詳細 / 条件。Map と同型。2026-10-16）。候補の行をタップすると詳細へ切り替える。
   * 最後のタブは localStorage に覚える（書込みは操作ハンドラのみ）。
   */
  const [narrowTab, setNarrowTab] = React.useState<"candidates" | "detail" | "conditions">("candidates");
  /**
   * 表示コンテキストの世代。条件・基準・評価指数が変わるか「消去」した時点で進める。
   * 走っている探索は結果の保存までは必ずやるが、世代がズレていたら画面は触らない
   * （中止ボタンで止めた場合は世代が同じなので、そこまでの上位が画面に出る）。
   */
  const bulkGenRef = React.useRef(0);
  /** 順位表の読み直しの合図（検索中に条件が変わって結果を直接出せなかったとき、マージ後に引き直す） */
  const [rankReload, setRankReload] = React.useState(0);
  /** 面（経済調整タイル・得点ボード拡張部）の選択パネル。 */
  const [facePicker, setFacePicker] = React.useState<"econ" | "ext" | null>(null);
  /** どのスロットの指定パネルを開いているか。 */
  const [picker, setPicker] = React.useState<{
    slotId: string;
    title: string;
    pool: string[];
    singleFix: boolean;
  } | null>(null);
  // 共有リンクトークンの捕捉（null=未捕捉、""=なし）。ボードの pendingHashRef と同型。
  const pendingShareRef = React.useRef<string | null>(null);
  // 共有ボタンの「コピーしました」表示対象行
  const [sharedCopiedId, setSharedCopiedId] = React.useState<string | null>(null);

  // 保存/共有された入力を丸ごと画面へ反映（build は決定論的なので完全再現）。
  // persist=false は共有リンク閲覧用: 受け手の記憶設定（localStorage・共有キー）
  // を書き換えずに表示だけ差し替える。
  const applyInput = React.useCallback((input: BuildSetupInput, persist: boolean) => {
    const m: SetupMode = input.mode === "lostFleet" ? "lostFleet" : "base";
    const p = Math.max(m === "lostFleet" ? 2 : 1, Math.min(4, input.playerCount ?? 4));
    setMode(m);
    setPlayers(p);
    setExtFaceMode(input.extensionFaceMode ?? "random");
    setEconFaceMode(input.econFaceMode ?? "random");
    const tr = (input as any).tileRules ?? {};
    setTileRules(tr);
    setSeed(input.seed);
    if (persist) {
      writeSharedExpansion(m);
      writeSharedPlayers(p);
      lsSet(LS.extFace, input.extensionFaceMode ?? "random");
      lsSet(LS.econFace, input.econFaceMode ?? "random");
      lsSet(LS.tileRules, JSON.stringify(tr));
    }
  }, []);

  // Restore language (shared with the map page) and remembered settings.
  useIsoLayoutEffect(() => {
    // 旧スケールの評価指数・結果を捨てる（読む前に1回。2026-07-31）
    resetStaleEvalScaleStorage();
    const v = lsGet("gaia_ui_lang");
    if (v === "ja" || v === "en") setLang(v);

    const m = readSharedExpansion();
    if (m) setMode(m);
    const p = readSharedPlayers();
    if (p) setPlayers(m === "lostFleet" ? Math.max(2, p) : p);
    const ef = lsGet(LS.extFace);
    if (ef === "random" || ef === "vp25" || ef === "shuttle") setExtFaceMode(ef);
    const ec = lsGet(LS.econFace);
    if (ec === "random" || ec === "A" || ec === "B") setEconFaceMode(ec);
    // タイル指定（2026-07-31 に ruleModes の復元と一緒に消え、リロードで既定に戻っていた。見直し S3）
    try {
      const raw = lsGet(LS.tileRules);
      if (raw) {
        // 形まで検証する（共有リンクと同じ。壊れた値で毎回画面が落ちないように。再見直し R19）
        const parsed = sanitizeTileRules(JSON.parse(raw));
        if (parsed) setTileRules(parsed);
      }
    } catch {
      // ignore
    }
    const bt = Number(lsGet(LS.bulkTrials));
    if (Number.isFinite(bt) && bt >= 1) setBulkTrials(Math.min(BULK_TRIALS_MAX, Math.floor(bt)));
    const bc = lsGet(LS.bulkCriterion);
    if (bc === "topBalance" || bc === "neutralBalance") setBulkCriterion(bc);
    const ly = lsGet(LS.layout);
    if (ly === "scroll" || ly === "fit") setLayout(ly);
    const nt = lsGet(LS.narrowTab);
    if (nt === "candidates" || nt === "detail" || nt === "conditions") setNarrowTab(nt);
    // 共有リンク（?s=）: マップの ?h= と同じ作法。初回にトークンを ref へ捕捉して
    // アドレスバーから除去し（Strict Mode の2回目実行でも ref から再適用）、
    // 上の localStorage 復元より後に view-only で上書きする。
    try {
      if (pendingShareRef.current === null) {
        const sp = new URLSearchParams(window.location.search);
        pendingShareRef.current = sp.get("s") ?? "";
        if (sp.get("s") !== null) {
          sp.delete("s");
          const qs = sp.toString();
          window.history.replaceState(null, "", window.location.pathname + (qs ? `?${qs}` : ""));
        }
      }
      const tok = pendingShareRef.current;
      if (tok) {
        const input = decodeSetupToken(tok);
        if (input) applyInput(input, false);
      }
    } catch {
      // ignore
    }
  }, [applyInput]);

  // Persisting change handlers. Settings are written ONLY on user interaction —
  // a write-on-mount effect would race the restore effect above: under React
  // Strict Mode the mount effects run twice, so the first pass's write (still
  // holding the defaults) clobbers the stored values before the second pass
  // re-reads them, resetting the user's remembered settings. (Seen live as the
  // Setup tab forgetting the Map tab's players/expansion.)
  // 人数/拡張(基本版/LF)の変更は共通バー onGlobalSelect が担当（下部で定義）。
  const changeExtFace = React.useCallback((v: ExtFaceMode) => {
    setExtFaceMode(v);
    lsSet(LS.extFace, v);
  }, []);
  const changeEconFace = React.useCallback((v: EconFaceMode) => {
    setEconFaceMode(v);
    lsSet(LS.econFace, v);
  }, []);
  const setLangPersist = React.useCallback((l: Lang) => {
    setLang(l);
    lsSet("gaia_ui_lang", l);
  }, []);

  const lf = mode === "lostFleet";

  // 現在の条件からビルド入力を構築（無効時フィールド省略の鉄則）。
  // 表示用 useMemo と保存リストへの記録（同じ入力を保存する）で共用する。
  // 基本版では LF 専用の枠・タイルの指定を生成と検索キーから外す（画面の指定は残す。見直し S8）
  const lfOnlyTiles = React.useMemo(
    () =>
      new Set(
        [
          SETUP_CATALOG.advancedTechLF,
          SETUP_CATALOG.boostersLF,
          SETUP_CATALOG.roundScoringLF,
          SETUP_CATALOG.finalScoringLF,
          SETUP_CATALOG.standardTechLF,
          SETUP_CATALOG.federationsGold,
          SETUP_CATALOG.artifacts,
        ].flatMap((g) => g.map((t) => t.id))
      ),
    []
  );
  const modeTileRules = React.useMemo(() => tileRulesForMode(tileRules, lf, lfOnlyTiles, defaultAdvancedTileRules()), [tileRules, lf, lfOnlyTiles]);
  const buildInput = React.useCallback(
    (s: string): BuildSetupInput => {
      return {
        seed: s,
        playerCount: players,
        ...(lf ? { mode: "lostFleet" as const } : {}),
        // 既定（どちらも random）はフィールドごと省略する。既定のままの条件が
        // 「推奨条件」と判定されるようにするため（2026-07-30 修正）。
        ...(lf && extFaceMode !== "random" ? { extensionFaceMode: extFaceMode } : {}),
        ...(lf && econFaceMode !== "random" ? { econFaceMode } : {}),
        ...(Object.keys(modeTileRules).length > 0 ? { tileRules: modeTileRules } : {}),
      };
    },
    [players, lf, extFaceMode, econFaceMode, modeTileRules]
  );

  const result = React.useMemo(() => buildSetupFromSeed(buildInput(seed)), [seed, buildInput]);

  // 評価指数（カテゴリ別係数）。Pair と localStorage を共有する。
  const [evalWeights, changeEvalWeight, resetEvalWeights, setAllEvalWeights] = useSetupWeights();
  // 種族優遇/冷遇（段階 1「条件の統一」2026-10-16）。色ごとの入力（useColorPref、localStorage gaia_setup_color_pref）は
  // 廃止し、探索プロファイルの種族優遇（Map / Pair と共有）を読む。検索の並びにだけ効く（評価表の値は変わらない）。
  const { active: activeSearchProfile } = useSearchProfiles();
  /** 上位 K（共有設定、帯の入力欄。未設定なら 人数＋2） */
  const sharedTopK = useSharedTopK();
  /** criterionScore へ渡す形。指定が無ければ undefined＝素通り。 */
  // 中身で memo する（2026-12-10）。検索開始時の bindSetupToActiveProfile でプロファイルが作り直されると
  // 優遇の中身が同じでも別オブジェクトになり、下の読み直し effect が始めたばかりの検索を止めていた。
  const factionPrefKey = stableStringify(activeSearchProfile?.factionPref ?? {});
  const factionPrefArg = React.useMemo<FactionPref | undefined>(() => {
    const pref = JSON.parse(factionPrefKey) as Record<string, number>;
    return Object.keys(pref).length > 0
      ? { w: SETUP_FACTION_PREF_W, byFaction: pref as Partial<Record<FactionId, number>> }
      : undefined;
  }, [factionPrefKey]);

  /**
   * いまの「条件」。シードだけを除いたビルド入力＋評価指数（2026-07-30）。
   * Map の searchKey と同じ考え方で、この内容から決まるキーで結果が分かれる。
   * 無効時フィールド省略は buildInput 側で守られているので、そのまま使える。
   */
  const conditionParams = React.useMemo(() => {
    const input = buildInput("") as any;
    delete input.seed;
    return { setup: input, evalWeights };
  }, [buildInput, evalWeights]);
  /** 条件プロファイルのキー（評価指数まで含む。同じ設定で指数違いを別名保存できる）。 */
  const conditionKey = React.useMemo(() => conditionKeyOf(conditionParams), [conditionParams]);
  /**
   * 結果バケツのキーは「セットアップの設定だけ」。生成されるセットアップは
   * 評価指数に依存しない（指数は評価・表示にしか効かない）ので、指数を変えても
   * 貯めた結果が見えなくならないようにする。
   */
  const bucketKey = React.useMemo(() => setupConditionKey(buildInput("")), [buildInput]);

  // ----- 保存リスト（ランキング骨組み: ピン留め→新しい順、TODO ⑧） -----
  const [saved, setSaved] = React.useState<SavedSetup[]>([]);
  const [savedView, setSavedView] = React.useState<"active" | "used">("active");
  const [profiles, setProfiles] = React.useState<Array<ConditionProfile<typeof conditionParams>>>([]);

  const [dbBlocked, setDbBlocked] = React.useState(false);

  /**
   * 評価表クリックで光らせるタイル（2026-07-30）。Map の #9 マーカーと同じ操作:
   * 単独クリックで置換、同じ所を再クリックで解除、Ctrl で複数選択。
   * タイルIDで持つので、レイアウトが変わっても該当タイルに付いて回る。
   */
  const [markSources, setMarkSources] = React.useState<Map<string, SetupMarkRequest>>(new Map());
  const onMark = React.useCallback((sourceId: string, req: SetupMarkRequest, additive: boolean) => {
    setMarkSources((prev) => {
      if (additive) {
        const next = new Map(prev);
        if (next.has(sourceId)) next.delete(sourceId);
        else next.set(sourceId, req);
        return next;
      }
      if (prev.has(sourceId) && prev.size === 1) return new Map();
      return new Map([[sourceId, req]]);
    });
  }, []);
  const activeSources = React.useMemo(() => new Set(markSources.keys()), [markSources]);
  /** タイルID -> 色。複数ソースが同じタイルを指したら先に選んだ色を使う。 */
  const markedTiles = React.useMemo(() => {
    const m = new Map<string, string>();
    for (const req of markSources.values()) {
      for (const id of req.tileIds) if (!m.has(id)) m.set(id, req.color);
    }
    return m;
  }, [markSources]);

  /**
   * 「既定値のままの条件」か。人数・拡張は使う人の選択なので判定に含めず、
   * ルール類と評価指数だけを見る。既定値を変えたら自動的に追随する
   * （固定の名前を保存しない＝今の既定と比べる。2026-07-30 要望）。
   */
  const isDefaultParams = React.useCallback((params: typeof conditionParams) => {
    const su: any = (params as any)?.setup ?? {};
    const noRules =
      su.extensionFaceMode === undefined &&
      su.econFaceMode === undefined &&
      // 指定が空の条件は tileRules を省いて保存されるので、無い ＝ 指定なし（既定ではない。見直し S6）。比較はキーの順に
      // 依らない stableStringify（見直し S7）
      stableStringify(su.tileRules ?? {}) === stableStringify(defaultAdvancedTileRules());
    const w = (params as any)?.evalWeights;
    return noRules && (!w || isDefaultWeights({ ...DEFAULT_SETUP_WEIGHTS, ...w }));
  }, []);

  const refreshProfiles = React.useCallback(async () => {
    const [rows, counts] = await Promise.all([
      listConditionProfiles<typeof conditionParams>(STORE_SETUP_PROFILES),
      countSetupsByCondition(),
    ]);
    // 件数は「その条件の設定が指す結果バケツ」から引く（キーの粒度が違うため）。
    setDbBlocked(isDbUpgradeBlocked());
    setProfiles(
      rows.map((r) => {
        const su = (r.params as any)?.setup ?? {};
        const bk = setupConditionKey({ ...su, seed: "" } as BuildSetupInput);
        return { ...r, resultCount: counts[bk] ?? 0 };
      })
    );
  }, []);

  /** 条件プロファイルを適用する（保存された条件を画面へ戻す）。 */
  const applyProfile = React.useCallback(
    (p: ConditionProfile<typeof conditionParams>) => {
      const setup = (p.params as any)?.setup ?? {};
      applyInput({ ...setup, seed } as BuildSetupInput, true);
      const w = (p.params as any)?.evalWeights as SetupWeights | undefined;
      setAllEvalWeights({ ...DEFAULT_SETUP_WEIGHTS, ...(w ?? {}) });
    },
    [applyInput, seed, setAllEvalWeights]
  );

  /** 条件を既定値へ戻す（結果は消さない）。Map の「既定値で新規」と同じ役割。 */
  const resetConditions = React.useCallback(() => {
    setExtFaceMode("random");
    lsSet(LS.extFace, "random");
    setEconFaceMode("random");
    lsSet(LS.econFace, "random");
    const dtr = defaultAdvancedTileRules();
    setTileRules(dtr);
    lsSet(LS.tileRules, JSON.stringify(dtr));
    resetEvalWeights();
    // 種族優遇（探索プロファイル側の設定）も「優遇なし」へ戻す（2026-10-17 ユーザー確定 4）。
    if (activeSearchProfile) updateSearchProfile(activeSearchProfile.id, { factionPref: {} });
  }, [resetEvalWeights, activeSearchProfile]);

  /** 条件の要約（プロファイル一覧の1行に出す）。 */
  const summarizeCondition = React.useCallback(
    (params: typeof conditionParams) => {
      const t = UI[lang];
      const su = (params as any)?.setup ?? {};
      const parts: string[] = [];
      parts.push(su.mode === "lostFleet" ? t.modeLF : t.modeBase);
      parts.push(`${t.players}${su.playerCount ?? 4}`);
      // いまの指定はこちら（全スロット共通のタイル指定）。除外は既定との差を数える
      // （countTileRules のコメント参照）。
      const nTile = countTileRules((su.tileRules ?? {}) as TileRules, defaultAdvancedTileRules());
      if (nTile.fix > 0) parts.push(`${t.modeFix}${nTile.fix}`);
      if (nTile.candidate > 0) parts.push(`${t.modeCandidate}${nTile.candidate}`);
      if (nTile.exclude > 0) parts.push(`${t.modeExclude}${nTile.exclude}`);
      if (su.extensionFaceMode) parts.push(`${t.extFaceModeLabel}:${su.extensionFaceMode}`);
      if (su.econFaceMode) parts.push(`${t.econFaceModeLabel}:${su.econFaceMode}`);
      const w = (params as any)?.evalWeights ?? {};
      const diff = Object.keys(w).filter((k) => (w as any)[k] !== (DEFAULT_SETUP_WEIGHTS as any)[k]).length;
      if (diff > 0) parts.push(`指数${diff}`);
      return parts.join(" / ");
    },
    [lang]
  );

  // ---------- 探索プロファイルとの接続（段階 1「条件の統一」2026-10-16） ----------
  /** いまの画面の条件（帯の「一致 / 差分あり」の比較と「登録」に使う） */
  const currentSearchProfileSetup = React.useMemo<SearchProfileSetup>(
    () => ({ conditionKey, params: conditionParams }),
    [conditionKey, conditionParams]
  );
  /** 帯の「登録した条件を適用」（条件プロファイルの適用と同じ経路） */
  const applySearchProfileSetup = React.useCallback(
    (s: SearchProfileSetup) => {
      const setup = (s.params as any)?.setup ?? {};
      applyInput({ ...setup, seed } as BuildSetupInput, true);
      const w = (s.params as any)?.evalWeights as SetupWeights | undefined;
      setAllEvalWeights({ ...DEFAULT_SETUP_WEIGHTS, ...(w ?? {}) });
    },
    [applyInput, seed, setAllEvalWeights]
  );
  const describeSearchProfileSetup = React.useCallback(
    (s: SearchProfileSetup) => summarizeCondition(s.params as typeof conditionParams),
    [summarizeCondition]
  );
  const describeSearchProfileMap = React.useCallback(
    (m: { templateId: string; searchKey: string }) => {
      const tid = m.templateId;
      return `${templateLabel(tid, lang)} · ${m.searchKey.slice(0, 8)}`;
    },
    [lang]
  );

  // 復元は読み取りのみ（書込みはユーザー操作ハンドラのみの規律）。
  React.useEffect(() => {
    let alive = true;
    void listSavedSetups().then((rows) => {
      if (alive) setSaved(rows);
    });
    void refreshProfiles();
    return () => {
      alive = false;
    };
  }, [refreshProfiles]);

  // 「生成」＝ランダムシードを引く＋その入力を自動記録。
  /** 記録に合わせて条件プロファイルも作る/更新する（Map が検索時に作るのと同じ）。 */
  const recordAndTrack = React.useCallback(
    (input: BuildSetupInput) => {
      void recordSetup(input).then(async (rows) => {
        setSaved(rows);
        await upsertConditionProfile(STORE_SETUP_PROFILES, conditionParams);
        await refreshProfiles();
      });
    },
    [conditionParams, refreshProfiles]
  );

  // 「ランダム」はシードを引くだけ（2026-10-17 ユーザー確定 6: 1 件ずつの自動保存はしない。保存は「この内容を記録」か候補の行の操作）。
  const handleRoll = React.useCallback(() => {
    setSeed(randomSeedString());
  }, []);

  const changeBulkTrials = React.useCallback((v: number) => {
    const n = Math.max(1, Math.min(BULK_TRIALS_MAX, Math.floor(v) || 1));
    setBulkTrials(n);
    lsSet(LS.bulkTrials, String(n));
  }, []);
  const changeBulkCriterion = React.useCallback((v: BulkCriterion) => {
    setBulkCriterion(v);
    lsSet(LS.bulkCriterion, v);
  }, []);

  /**
   * 保存済みランキングを読み直す。条件・基準・評価指数のどれが変わっても引き直す
   * （スコアは保存値ではなく、いまの評価指数で再計算される）。走っている探索は
   * 止める —— 止めないと、次のチャンクが旧条件の結果で表を上書きしてしまう。
   */
  React.useEffect(() => {
    let alive = true;
    bulkGenRef.current += 1;
    bulkStopFnRef.current?.();
    void listRanking({
      conditionKey: bucketKey,
      criterion: bulkCriterion,
      playerCount: players,
      lostFleet: lf,
      weights: evalWeights,
      factionPref: factionPrefArg,
      topK: sharedTopK,
    }).then((rows) => {
      if (alive) setBulkRows(rows);
    });
    return () => {
      alive = false;
    };
  }, [bucketKey, bulkCriterion, players, lf, evalWeights, factionPrefArg, sharedTopK, rankReload]);

  const handleBulkSearch = React.useCallback(() => {
    if (bulkBusy) {
      // 停止。世代は進めないので、そこまでの上位はマージされて画面にも出る。
      bulkStopFnRef.current?.();
      return;
    }
    const total = Math.max(1, Math.min(BULK_TRIALS_MAX, Math.floor(bulkTrials) || 1));
    const seeds = Array.from({ length: total }, () => randomSeedString());
    const baseInput = buildInput("") as any;
    delete baseInput.seed;
    // 検索を実行した条件を探索プロファイルの Setup 部として登録する（無ければ「既定」を作る。2026-10-16）。
    bindSetupToActiveProfile({ conditionKey, params: conditionParams }, DEFAULT_PROFILE_NAME[lang]);
    // 検索中に条件が変わってもこの回の結果は「開始時の条件」のバケツへ入れる。
    const forKey = bucketKey;
    const forCriterion = bulkCriterion;
    const myGen = bulkGenRef.current;

    setBulkBusy(true);
    setBulkDone(0);
    setBulkTotal(total);
    setBulkMode(null);

    // ワーカー優先（Map と同じ作法。2026-10-16）。途中で止めても見つけた上位は失わない。
    void runSetupSearch(
      {
        seeds,
        criterion: forCriterion,
        playerCount: players,
        lostFleet: lf,
        weights: evalWeights,
        factionPref: factionPrefArg,
        topN: BULK_TOP_N,
        baseInput,
        topK: sharedTopK,
      },
      {
        onProgress: (done) => setBulkDone(done),
        onMode: (m) => setBulkMode(m),
        onStopHandle: (stop) => {
          bulkStopFnRef.current = stop;
        },
      }
    )
      .then((run) =>
        mergeRanking({
          conditionKey: forKey,
          criterion: forCriterion,
          playerCount: players,
          lostFleet: lf,
          weights: evalWeights,
          factionPref: factionPrefArg,
          topK: sharedTopK,
          fresh: run.results.map((r) => ({ seed: r.seed, input: r.input, score: r.score })),
          cap: BULK_TOP_N,
        })
          .then((rows) => {
            // マージ中に条件・基準を変えられていたら、その表示を壊さない。結果は開始時の条件のバケツへ
            // 入っているので、いまの条件で順位表を引き直す（同じバケツなら今回の結果も出る。2026-12-10）。
            if (bulkGenRef.current !== myGen) {
              setRankReload((n) => n + 1);
              return;
            }
            setBulkRows(rows);
          })
          .catch(() => {
            // DB が使えないときは今回ぶんだけでも見せる（保存はされない）。
            if (bulkGenRef.current !== myGen) return;
            setBulkRows(
              run.results.map((r) => ({
                id: `${forKey}:${forCriterion}:${r.seed}`,
                conditionKey: forKey,
                criterion: forCriterion,
                seed: r.seed,
                input: r.input,
                score: r.score,
                createdAt: 0,
              }))
            );
          })
      )
      .finally(() => {
        bulkStopFnRef.current = null;
        setBulkBusy(false);
      });
  }, [bulkBusy, bulkTrials, buildInput, bucketKey, bulkCriterion, players, lf, evalWeights, factionPrefArg, conditionKey, conditionParams, lang, sharedTopK]);

  const handleBulkClear = React.useCallback(() => {
    bulkGenRef.current += 1;
    bulkStopFnRef.current?.();
    setBulkRows([]);
    void clearRanking(bucketKey, bulkCriterion);
  }, [bucketKey, bulkCriterion]);

  const selectNarrowTab = React.useCallback((tab: "candidates" | "detail" | "conditions") => {
    setNarrowTab(tab);
    lsSet(LS.narrowTab, tab);
  }, []);

  // 手入力シードなど、表示中の内容を明示的に記録する補助ボタン。
  const handleRecordCurrent = React.useCallback(() => {
    recordAndTrack(buildInput(seed));
  }, [buildInput, seed, recordAndTrack]);

  const currentId = React.useMemo(() => setupHistoryId(buildInput(seed)), [buildInput, seed]);

  /**
   * 候補一覧（2026-10-16 ユーザー確定 C-(a)）: 検索の上位（setupRanking。条件×基準ごと上位 20）と保存したセットアップ
   * （setupHistory。ピン留め・使用済み）を 1 つの表にする。シードで突き合わせ、保存だけの行は基準値をここで計算する
   * （0.25ms/件。表示するのはいまの条件バケツの行だけなので、上限 100 ＋ 20 件でも数十 ms）。
   * 並びは ピン留め → 基準値の高い順 → 新しい順。各行に強い種族 4 つ（背景は母星色。2026-07-31 要望）。
   */
  const candidateRows = React.useMemo(() => {
    type Row = {
      seed: string;
      input: BuildSetupInput;
      score: number;
      ranked: boolean;
      saved: SavedSetup | null;
      top: Array<FactionDef & { score: number }>;
    };
    const bySeed = new Map<string, Row>();
    const topOf = (input: BuildSetupInput): Row["top"] => {
      try {
        const rowLf = input.mode === "lostFleet";
        const scores = scoreSetupFactions(buildSetupFromSeed(input), evalWeights);
        const defs = factionsForMode(rowLf);
        return topFactions(scores, 4, rowLf)
          .map((id) => defs.find((d) => d.id === id))
          .filter((d): d is FactionDef => !!d)
          .map((d) => ({ ...d, score: scores[d.id] }));
      } catch {
        return [];
      }
    };
    for (const r of bulkRows) {
      bySeed.set(r.seed, { seed: r.seed, input: r.input, score: r.score, ranked: true, saved: null, top: topOf(r.input) });
    }
    for (const r of saved) {
      if (r.conditionKey !== bucketKey) continue;
      const hit = bySeed.get(r.seed);
      if (hit) {
        hit.saved = r;
        continue;
      }
      let score = Number.NaN;
      try {
        // 上位 K は検索・順位表と同じ共有設定（見直し S4。省くと人数＋2 で採点され、検索で入った行と基準がずれていた）
        score = scoreOf(r.input, bulkCriterion, players, lf, evalWeights, factionPrefArg, sharedTopK);
      } catch {
        // 壊れた入力は基準値なしで出す（行自体は表示に使える）
      }
      bySeed.set(r.seed, { seed: r.seed, input: r.input, score, ranked: false, saved: r, top: topOf(r.input) });
    }
    const rows = Array.from(bySeed.values());
    rows.sort((a, b) => {
      const pa = a.saved?.pinned ? 1 : 0;
      const pb = b.saved?.pinned ? 1 : 0;
      if (pa !== pb) return pb - pa;
      const sa = Number.isFinite(a.score) ? a.score : -Infinity;
      const sb = Number.isFinite(b.score) ? b.score : -Infinity;
      if (sa !== sb) return sb - sa;
      return (b.saved?.createdAt ?? 0) - (a.saved?.createdAt ?? 0) || (a.seed < b.seed ? -1 : 1);
    });
    return rows;
  }, [bulkRows, saved, bucketKey, bulkCriterion, players, lf, evalWeights, factionPrefArg, sharedTopK]);

  /** 候補の行の操作（保存・ピン留め・使用済み・削除）。保存していない検索結果はピン留め／使用済みで自動的に保存する */
  const saveRow = React.useCallback(
    (input: BuildSetupInput) => recordSetup(input).then(async (rows) => {
      setSaved(rows);
      await upsertConditionProfile(STORE_SETUP_PROFILES, conditionParams);
      await refreshProfiles();
      return rows;
    }),
    [conditionParams, refreshProfiles]
  );
  const toggleRowPinned = React.useCallback(
    (input: BuildSetupInput, savedRow: SavedSetup | null) => {
      const id = setupHistoryId(input);
      if (savedRow) void setSetupPinned(id, !savedRow.pinned).then(setSaved);
      else void saveRow(input).then(() => setSetupPinned(id, true)).then(setSaved);
    },
    [saveRow]
  );
  const toggleRowUsed = React.useCallback(
    (input: BuildSetupInput, savedRow: SavedSetup | null) => {
      const id = setupHistoryId(input);
      if (savedRow) void setSetupUsed(id, !savedRow.used).then(setSaved);
      else void saveRow(input).then(() => setSetupUsed(id, true)).then(setSaved);
    },
    [saveRow]
  );
  const deleteRow = React.useCallback(
    (seedOf: string, input: BuildSetupInput, savedRow: SavedSetup | null) => {
      if (savedRow) void deleteSavedSetup(savedRow.id).then(setSaved);
      setBulkRows((prev) => prev.filter((r) => r.seed !== seedOf));
      void deleteRankingBySeed(setupConditionKey(input), seedOf);
    },
    []
  );

  // 表示中のセットアップが変わったらマーカーを消す（別の卓のタイルが光ったままに
  // ならないように。Map の markHashRef と同じ考え方）。
  const markKeyRef = React.useRef<string>("");
  React.useEffect(() => {
    if (markKeyRef.current !== currentId) {
      markKeyRef.current = currentId;
      setMarkSources((prev) => (prev.size ? new Map() : prev));
    }
  }, [currentId]);

  // 船ルールの充足不能な組み合わせはエラーにせず警告表示（2026-07-23 要望）。

  const t = UI[lang];
  const isNarrow = useIsNarrow();

  // 共通バーからの人数/拡張選択（LFは2人以上へクランプ）。共有localStorageへ書込。
  const onGlobalSelect = React.useCallback((p: number, e: Expansion) => {
    const m: SetupMode = e === "lostFleet" ? "lostFleet" : "base";
    const np = m === "lostFleet" ? Math.max(2, p) : p;
    setMode(m);
    setPlayers(np);
    writeSharedExpansion(m);
    writeSharedPlayers(np);
  }, []);

  /** そのスロットに入りうるタイルの一覧（指定パネルの選択肢）。 */
  const poolFor = React.useCallback(
    (kind: string): string[] => {
      const ids = (g: { id: string }[]) => g.map((t) => t.id);
      switch (kind) {
        case "std":
          return ids(SETUP_CATALOG.standardTech);
        case "adv":
          return lf
            ? [...ids(SETUP_CATALOG.advancedTech), ...ids(SETUP_CATALOG.advancedTechLF)]
            : ids(SETUP_CATALOG.advancedTech);
        case "booster":
          return lf
            ? [...ids(SETUP_CATALOG.boosters), ...ids(SETUP_CATALOG.boostersLF)]
            : ids(SETUP_CATALOG.boosters);
        case "rs":
          return lf
            ? [...ids(SETUP_CATALOG.roundScoring), ...ids(SETUP_CATALOG.roundScoringLF)]
            : ids(SETUP_CATALOG.roundScoring);
        case "fs":
          return lf
            ? [...ids(SETUP_CATALOG.finalScoring), ...ids(SETUP_CATALOG.finalScoringLF)]
            : ids(SETUP_CATALOG.finalScoring);
        case "fed":
          return ids(SETUP_CATALOG.federations);
        case "shipTech":
          return ids(SETUP_CATALOG.standardTechLF);
        case "goldFed":
          return ids(SETUP_CATALOG.federationsGold);
        case "artifacts":
          return ids(SETUP_CATALOG.artifacts);
        default:
          return [];
      }
    },
    [lf]
  );

  const openPicker = React.useCallback(
    (slotId: string, title: string, kind: string, singleFix: boolean) => {
      setPicker({ slotId, title, pool: sortTilesByBehavior(poolFor(kind)), singleFix });
    },
    [poolFor]
  );

  const changeTileRule = React.useCallback(
    (slotId: string, tileId: string, mode: TileRuleMode | null, singleFix: boolean) => {
      setTileRules((prev) => {
        const next = setTileRule(prev, slotId, tileId, mode, { singleFix });
        lsSet(LS.tileRules, JSON.stringify(next));
        return next;
      });
    },
    []
  );

  const pickHint = lang === "ja" ? "クリックでこの枠のタイルを指定" : "Click to constrain this slot";

  /**
   * タイル1枚。slot を渡すとクリックで指定パネルが開く。
   * singleFix=false は順不同の枠（複数「含む」を許す）。
   */
  const tileCell = (
    id: string,
    tag?: string,
    full?: boolean,
    slot?: { slotId: string; title: string; kind: string; singleFix?: boolean }
  ) => (
    <TileCellView
      key={id + (tag ?? "")}
      id={id}
      tag={tag}
      lang={lang}
      lf={lf}
      full={full}
      mark={markedTiles.get(id)}
      pinned={slot ? hasRule(modeTileRules, slot.slotId) : false}
      unmet={slot ? !!result.unmetRules?.includes(slot.slotId) : false}
      pickLabel={slot ? `${slot.title} — ${pickHint}` : undefined}
      onPick={
        slot ? () => openPicker(slot.slotId, slot.title, slot.kind, slot.singleFix !== false) : undefined
      }
    />
  );

  return (
    <>
      {/* 面の選択（経済調整タイル・得点ボード拡張部）。既定はどちらもランダム。 */}
      {facePicker ? (
        <div
          onClick={() => setFacePicker(null)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.35)",
            zIndex: 60,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "white",
              borderRadius: T.radius,
              padding: T.pad,
              maxWidth: 420,
              width: "100%",
              boxShadow: "0 8px 30px rgba(0,0,0,0.3)",
            }}
          >
            <div style={{ fontWeight: 700, fontSize: T.fontHead, marginBottom: 8 }}>
              {facePicker === "econ" ? t.econFaceModeLabel : t.scoringExtension}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {(facePicker === "econ"
                ? ([
                    { v: "random", label: t.econFaceRandom, img: null },
                    { v: "A", label: t.faceA, img: "FACE_ECON_A" },
                    { v: "B", label: t.faceB, img: "FACE_ECON_B" },
                  ] as const)
                : ([
                    { v: "random", label: t.extFaceRandom, img: null },
                    { v: "vp25", label: t.faceVp25, img: "FACE_EXT_VP25" },
                    { v: "shuttle", label: t.faceShuttle, img: "FACE_EXT_SHUTTLE" },
                  ] as const)
              ).map((o) => {
                const cur = facePicker === "econ" ? econFaceMode : extFaceMode;
                const active = cur === o.v;
                return (
                  <button
                    key={o.v}
                    onClick={() => {
                      if (facePicker === "econ") changeEconFace(o.v as EconFaceMode);
                      else changeExtFace(o.v as ExtFaceMode);
                    }}
                    style={{
                      display: "flex",
                      gap: 10,
                      alignItems: "center",
                      padding: "6px 8px",
                      borderRadius: 6,
                      border: active ? "2px solid #1b6b2f" : T.borderSoft,
                      background: active ? "#e7f6ea" : "white",
                      fontWeight: active ? 700 : 400,
                      textAlign: "left",
                    }}
                  >
                    {o.img ? <TileImage imageId={o.img} alt={o.label} /> : null}
                    <span style={{ fontSize: 12 }}>{o.label}</span>
                  </button>
                );
              })}
            </div>
            <div style={{ display: "flex", marginTop: 8 }}>
              <button onClick={() => setFacePicker(null)} style={{ marginLeft: "auto", fontSize: 11, padding: "3px 8px" }}>
                {t.pickClose}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* タイル指定パネル（クリックしたスロットの候補一覧）。2026-07-30。 */}
      {picker ? (
        <div
          onClick={() => setPicker(null)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.35)",
            zIndex: 60,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "white",
              borderRadius: T.radius,
              padding: T.pad,
              maxWidth: 760,
              width: "100%",
              maxHeight: "80vh",
              overflowY: "auto",
              boxShadow: "0 8px 30px rgba(0,0,0,0.3)",
            }}
          >
            <div style={{ display: "flex", gap: 10, alignItems: "baseline", marginBottom: 8, flexWrap: "wrap" }}>
              <div style={{ fontWeight: 700, fontSize: T.fontHead }}>{picker.title}</div>
              <div style={{ fontSize: T.fontNote, color: T.fgMuted }}>
                {picker.singleFix ? t.pickNotePositional : t.pickNoteMembership}
              </div>
              <button
                onClick={() => {
                  // 並んでいるタイルだけ外す（基本版で見えない LF 専用の指定は残す。再見直し R17）
                  const shown = new Set(picker.pool);
                  for (const tid of Object.keys(tileRules[picker.slotId] ?? {})) {
                    if (shown.has(tid)) changeTileRule(picker.slotId, tid, null, picker.singleFix);
                  }
                }}
                style={{ marginLeft: "auto", fontSize: 11, padding: "3px 8px" }}
              >
                {t.pickClear}
              </button>
              <button onClick={() => setPicker(null)} style={{ fontSize: 11, padding: "3px 8px" }}>
                {t.pickClose}
              </button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {picker.pool.map((tid) => {
                const mode = tileRules[picker.slotId]?.[tid] ?? null;
                const modes: Array<{ v: TileRuleMode | null; label: string; color: string }> = [
                  { v: null, label: t.modeDefault, color: "#888" },
                  { v: "fix", label: picker.singleFix ? t.modeFix : t.modeInclude, color: "#1b6b2f" },
                  { v: "candidate", label: t.modeCandidate, color: "#1f5fa8" },
                  { v: "exclude", label: t.modeExclude, color: "#b3261e" },
                ];
                return (
                  <div
                    key={tid}
                    style={{
                      display: "flex",
                      gap: 8,
                      alignItems: "center",
                      flexWrap: "wrap",
                      border: T.borderSoft,
                      borderRadius: 6,
                      padding: "4px 6px",
                      background: mode ? "#f2f7ff" : undefined,
                    }}
                  >
                    <SmallTile id={tid} lang={lang} lf={lf} size={44} />
                    <div style={{ fontSize: 12, flex: "1 1 200px", minWidth: 140 }}>
                      <div style={{ fontWeight: 700 }}>{labelOf(tid, lang)}</div>
                      <div style={{ fontSize: 11, color: T.fgMuted }}>{effectOf(tid, lang) ?? ""}</div>
                    </div>
                    <div style={{ display: "flex", gap: 4 }}>
                      {modes.map((m) => (
                        <button
                          key={String(m.v)}
                          onClick={() => changeTileRule(picker.slotId, tid, m.v, picker.singleFix)}
                          style={{
                            fontSize: 11,
                            padding: "3px 8px",
                            fontWeight: mode === m.v ? 700 : 400,
                            color: mode === m.v ? "#fff" : m.color,
                            background: mode === m.v ? m.color : undefined,
                            border: `1px solid ${m.color}`,
                            borderRadius: 5,
                          }}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* マーカーの点滅。要素自体に付けるのでレイアウトが変わっても追従する。
          「指定」バッジは画像へ重ねる（TileCellView）。**狭い画面では文字を消して
          緑の丸にする**（2026-08-02 ユーザー確定・案B）—— バッジは 24x14px の
          固定サイズなので、本番375px の列52px（画像35px）では画像の横幅の7割を
          覆ってしまう。丸なら 8px（23%）で済む。指定の有無は枠の背景色（#e7f6ea）と
          緑の枠線でも分かるので、文字が消えても見分けは付く。
          閾値 560px は「fit で列が 80px を切るあたり」＝スマホだけが対象になる幅
          （列幅 ≒ (画面幅 - 23 - gap8*5) / 6）。 */}
      <style>{`@keyframes setupTileBlink{0%,100%{opacity:1}50%{opacity:.45}} .setup-tile-marked{animation:setupTileBlink 1.1s ease-in-out infinite}
.setup-pin-badge{position:absolute;top:2px;right:2px;font-size:9px;line-height:12px;font-weight:700;color:#1b6b2f;background:rgba(255,255,255,.82);border:1px solid #8fc79f;border-radius:4px;padding:0 2px;pointer-events:none}
.setup-pin-unmet{color:#b3261e;border-color:#e8a39d}
@media (max-width:560px){.setup-pin-badge{width:8px;height:8px;padding:0;font-size:0;line-height:0;border-radius:50%;background:#1b6b2f;border-color:rgba(255,255,255,.9)}.setup-pin-unmet{background:#b3261e}}
.setup-tracks-fit{--setup-tile-w:100%;--setup-tile-max:100%;--setup-col-w:minmax(0,128px);--setup-col-gap:8px;--setup-row-gap:6px;--setup-tile-pad-y:6px;--setup-tile-pad-x:8px;--setup-tile-max-h:110px}
@supports (width:1cqw){.setup-tracks-wrap{container-type:inline-size}.setup-tracks-fit{--setup-col-w:min(128px,15.84cqw);--setup-col-gap:min(8px,.99cqw);--setup-row-gap:min(6px,.74cqw);--setup-tile-pad-y:min(6px,.74cqw);--setup-tile-pad-x:min(8px,.99cqw);--setup-tile-max-h:min(110px,13.61cqw)}}`}</style>
      <GlobalBar
        active="setup"
        players={players}
        expansion={lf ? "lostFleet" : "base"}
        onSelect={onGlobalSelect}
        lang={lang}
        onLang={setLangPersist}
      />
      {/* 探索条件の帯（プロファイル・種族優遇・Map / Setup の登録状態。段階 1、2026-10-16） */}
      <ConditionBar
        page="setup"
        lang={lang}
        lf={lf}
        currentSetup={currentSearchProfileSetup}
        onApplySetup={applySearchProfileSetup}
        describeMap={describeSearchProfileMap}
        describeSetup={describeSearchProfileSetup}
      />
    <PageBody>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ fontWeight: 700, fontSize: 16 }}>{t.title}</div>
      </div>

      {/* 「全タイルは実物確認済み。重みは仮設定」の注記は 2026-10-03 に削除した
          （重みは 2026-09-19 に全表で入力が一巡し、仮設定ではなくなったため）。 */}

      {/* 2カラム（共通 TwoCol）。ソース順は右(セットアップ)→左(検索条件)。 */}
      <TwoCol
        right={
          <>
          <SectionTitle>{t.setupArea}</SectionTitle>

      {/* Research tracks: per column, top to bottom —
          [track-top tile (terra=federation Lv5 / eco=econ adjustment face)]
          -> advanced -> standard。
          旧「回避/強制」プルダウンは全スロットのタイル指定へ統合したので廃止
          （キュレーション済みの除外はタイル指定の既定値に入っている。2026-07-30）。 */}
      {/* "fit" のときは節を container にして、grid の寸法を節の幅（cqw）から出す。 */}
      <section className={layout === "fit" ? "setup-tracks-wrap" : undefined}>
        <div style={{ fontWeight: 700, marginBottom: 6, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span>{t.researchTracks}</span>
          <button
            type="button"
            onClick={() => {
              const next: SetupLayout = layout === "fit" ? "scroll" : "fit";
              setLayout(next);
              lsSet(LS.layout, next);
            }}
            style={{
              fontSize: 11,
              fontWeight: 400,
              padding: "2px 8px",
              borderRadius: 6,
              border: T.borderSoft,
              background: "#fff",
              cursor: "pointer",
            }}
          >
            {`${t.layoutLabel}: ${layout === "fit" ? t.layoutFit : t.layoutScroll}`}
          </button>
        </div>
        {/* 列はタイル幅ちょうど（TILE_COL_W）で、余った幅に広がらないようにする。
            以前は grid の 1fr で引き伸ばしていたので、広い画面だと列間が
            300px 以上空いて読みづらかった（2026-07-31 指摘）。
            6トラックは盤面と同じく必ず横一列に並べたいので折り返さない。
            "scroll"（既定）は列幅を固定して、入りきらない幅ではこの節だけ横スクロール。
            "fit" は6列を画面幅へ収める（2026-08-02 要望。Android で2列ずつしか
            見えなかったため）。"fit" のときだけ .setup-tracks-fit の CSS 変数を流して、
            列幅・列間・枠の余白・画像の高さを同じ縮小率で縮める（2026-09-20。
            変数を置かない他の節は 110px / 6px 8px のままで影響しない）。 */}
        <div
          className={layout === "fit" ? "setup-tracks-fit" : undefined}
          style={{
            // 6トラック×4段の grid。**列ごとの縦積み（flex）ではなく grid にしてある**のは、
            // 段の高さを列をまたいで揃えるため。flex だとトラック名の行数（航行=1行 /
            // ガイアプロジェクト=3行）と「指定」バッジの有無（枠 77px / 61px）で
            // 列ごとに高さがずれ、タイルがガタガタに並んでいた（2026-08-02 指摘）。
            display: "grid",
            gridTemplateColumns:
              layout === "fit" ? "repeat(6, var(--setup-col-w))" : `repeat(6, ${TILE_COL_W}px)`,
            gap: layout === "fit" ? "var(--setup-row-gap) var(--setup-col-gap)" : "6px 8px",
            alignItems: "start",
            overflowX: layout === "fit" ? "visible" : "auto",
            paddingBottom: 4,
          }}
        >
          {RESEARCH_TRACK_IDS.map((track, ci) => {
            const showEconTop = track === "eco" && lf && result.mode === "lostFleet";
            const econFaceLabel =
              showEconTop && result.mode === "lostFleet"
                ? result.econTileFace === "A"
                  ? t.faceA
                  : t.faceB
                : "";
            const col = ci + 1;
            return (
              <React.Fragment key={track}>
                {/* 1段目: トラック名。行数が列ごとに違うので**下端で**そろえる
                    （上端でそろえると、名前が3行の列だけタイルが下がる） */}
                <div
                  style={{
                    gridColumn: col,
                    gridRow: 1,
                    alignSelf: "end",
                    fontSize: layout === "fit" ? 11 : 12,
                    fontWeight: 700,
                    opacity: 0.8,
                  }}
                >
                  {lang === "ja" ? TRACK_LABEL[track].ja : TRACK_LABEL[track].en}
                </div>
                {/* 2段目: トラック上部スロット（同盟タイル／経済調整タイルの面）。
                    段の高さは中身がいちばん高い列で決まるので、以前のような
                    minHeight での高さ確保は要らなくなった */}
                <div
                  style={{
                    gridColumn: col,
                    gridRow: 2,
                    alignSelf: "end",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "flex-end",
                  }}
                >
                  {track === "terra" ? tileCell(result.federationLv5, t.fedTag, false, { slotId: "fed", title: t.federationLv5, kind: "fed" }) : null}
                  {showEconTop && result.mode === "lostFleet" ? (
                    <div
                      title={`${result.econTileFace === "A" ? t.econFaceA : t.econFaceB}
${pickHint}`}
                      onClick={() => setFacePicker("econ")}
                      style={{
                        cursor: "pointer",
                        border: econFaceMode !== "random" ? "1px solid #8fc79f" : "1px solid #ddd",
                        borderRadius: 8,
                        padding: "var(--setup-tile-pad-y, 6px) var(--setup-tile-pad-x, 8px)",
                        fontSize: 12,
                        background: econFaceMode !== "random" ? "#e7f6ea" : "#fafafa",
                        width: "var(--setup-tile-w, fit-content)",
                        boxSizing: "border-box", // tileCell と同じ理由（padding を幅に含める）
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "flex-start",
                        gap: 4,
                      }}
                    >
                      <span style={{ fontSize: 11, opacity: 0.7 }}>
                        {`${t.econTag} ${econFaceLabel}`}
                        {econFaceMode !== "random" ? (
                          <span style={{ color: "#1b6b2f", fontWeight: 700, marginLeft: 4 }}>指定</span>
                        ) : null}
                      </span>
                      <TileImage
                        imageId={result.econTileFace === "A" ? "FACE_ECON_A" : "FACE_ECON_B"}
                        alt="econ face"
                      />
                    </div>
                  ) : null}
                </div>
                {/* 3・4段目: 上級／標準。**タイル名のタグは出さない**（2026-08-02 確定）
                    —— 狭い幅では文字より絵柄を優先する。上級か標準かは絵柄で見分けが
                    付くうえ、段の位置でも決まっている（ホバーの tooltip には残る）。
                    **セルは alignSelf:stretch ＋ display:grid** にしてある —— 既定の
                    上端そろえだと枠の下端が中身の高さでずれるので、枠自体を
                    段の高さまで伸ばして下端までそろえる（子が1つなので grid で足りる）。 */}
                <div style={{ gridColumn: col, gridRow: 3, alignSelf: "stretch", display: "grid" }}>
                  {tileCell(result.advancedTech.byTrack[track], undefined, false, { slotId: `adv:${track}`, title: `${t.advanced} / ${lang === "ja" ? TRACK_LABEL[track].ja : TRACK_LABEL[track].en}`, kind: "adv" })}
                </div>
                <div style={{ gridColumn: col, gridRow: 4, alignSelf: "stretch", display: "grid" }}>
                  {tileCell(result.standardTech.byTrack[track], undefined, false, { slotId: `std:${track}`, title: `${t.standard} / ${lang === "ja" ? TRACK_LABEL[track].ja : TRACK_LABEL[track].en}`, kind: "std" })}
                </div>
              </React.Fragment>
            );
          })}
        </div>
      </section>

      {/* Free-row standard tiles */}
      <section>
        <div style={{ fontWeight: 700, marginBottom: 6 }}>{t.freeStandard}</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-start" }}>
          {result.standardTech.free.map((id) => tileCell(id, undefined, false, { slotId: "stdFree", title: t.freeStandard, kind: "std", singleFix: false }))}
        </div>
      </section>

      {/* Round scoring, rounds 1..6 */}
      <section>
        <div style={{ fontWeight: 700, marginBottom: 6 }}>{t.roundScoring}</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-start" }}>
          {result.roundScoring.map((id, i) => tileCell(id, `${t.round}${i + 1}`, false, { slotId: `rs:${i}`, title: `${t.roundScoring} ${t.round}${i + 1}`, kind: "rs" }))}
        </div>
      </section>

      {/* Federation Lv5 は研究トラック（テラフォーミング列上部）へ移動済み */}

      {/* Final scoring, 2 of 6 (原寸表示) */}
      <section>
        <div style={{ fontWeight: 700, marginBottom: 6 }}>{t.finalScoring}</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-start" }}>
          {result.finalScoring.map((id, i) => tileCell(id, undefined, true, { slotId: `fs:${i}`, title: `${t.finalScoring} ${i + 1}`, kind: "fs" }))}
        </div>
      </section>

      {/* Lost Fleet: scoring-board extension + ships + econ tile face */}
      {lf && result.mode === "lostFleet" ? (
        <>
          <section>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>{t.scoringExtension}</div>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-start" }}>
              {tileCell(result.advancedTech.extension!, t.extensionAdv, false, { slotId: "advExt", title: t.extensionAdv, kind: "adv" })}
              <div
                title={pickHint}
                onClick={() => setFacePicker("ext")}
                style={{
                  fontSize: 12,
                  opacity: 0.85,
                  display: "flex",
                  flexDirection: "column",
                  gap: 4,
                  cursor: "pointer",
                  border: extFaceMode !== "random" ? "1px solid #8fc79f" : "1px solid transparent",
                  background: extFaceMode !== "random" ? "#e7f6ea" : undefined,
                  borderRadius: 8,
                  padding: "4px 6px",
                }}
              >
                <TileImage
                  imageId={result.extensionFace === "vp25" ? "FACE_EXT_VP25" : "FACE_EXT_SHUTTLE"}
                  alt="extension face"
                />
                {t.extensionFaceLabel}: {result.extensionFace === "vp25" ? t.faceVp25 : t.faceShuttle}
                {extFaceMode !== "random" ? (
                  <span style={{ color: "#1b6b2f", fontWeight: 700 }}>指定</span>
                ) : null}
              </div>
              {/* 経済調整タイルは研究トラック（経済列上部）へ移動済み */}
            </div>
          </section>

          <section>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>{t.ships}</div>
            {/* 船カードはタイル1枚ぶんの幅（SHIP_CARD_W）に固定する。以前は grid の
                1fr で余白いっぱいに広げていたので、110px のタイルを載せた枠が
                500px 近くまで伸びて右ペイン全体を圧迫していた（2026-07-31 指摘）。 */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-start" }}>
              {result.ships!.map((ship) => {
                return (
                  <div key={ship} style={{ width: SHIP_CARD_W, border: "1px solid #ddd", borderRadius: 8, padding: 8, display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.8 }}>
                      {lang === "ja" ? SHIP_LABEL[ship].ja : SHIP_LABEL[ship].en}
                    </div>
                    {tileCell(result.goldFederations![ship]!, t.goldFed, false, { slotId: `goldFed:${ship}`, title: `${t.goldFed} / ${lang === "ja" ? SHIP_LABEL[ship].ja : SHIP_LABEL[ship].en}`, kind: "goldFed" })}
                    {result.shipTech![ship] ? tileCell(result.shipTech![ship]!, t.shipTechLabel, false, { slotId: `shipTech:${ship}`, title: `${t.shipTechLabel} / ${lang === "ja" ? SHIP_LABEL[ship].ja : SHIP_LABEL[ship].en}`, kind: "shipTech" }) : null}
                  </div>
                );
              })}
            </div>
          </section>

          {/* アーティファクトは船カードの中では縦積みになり、トワイライトの列だけが
              他の3倍の高さになっていた（節全体で 982px）。横に流す独立した節へ出す。
              トワイライトのものであることは見出しで示す（2026-07-31）。 */}
          {result.artifacts && result.artifacts.length > 0 ? (
            <section>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>{t.artifactsLabel}</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-start" }}>
                {result.artifacts.map((id) =>
                  tileCell(id, undefined, false, {
                    slotId: "artifacts",
                    title: t.artifactsLabel,
                    kind: "artifacts",
                    singleFix: false,
                  })
                )}
              </div>
            </section>
          ) : null}
        </>
      ) : null}

      {/* Boosters (only the ones in play; unused ones go back to the box; 原寸表示) */}
      <section>
        <div style={{ fontWeight: 700, marginBottom: 6 }}>{t.boosters}</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-start" }}>
          {result.boosters.available.map((id) => tileCell(id, undefined, true, { slotId: "booster", title: t.boosters, kind: "booster", singleFix: false }))}
        </div>
      </section>

      {/* Muaked/Tinkerroid planet-transform satellites: 7 colors in board order.
          惑星改造ボードは LF の内容物で、使うのは LF の2種族だけ。基本版では
          その2種族を選べないので出さない（2026-07-31）。 */}
      {lf ? (
      <section>
        <div style={{ fontWeight: 700, marginBottom: 2 }}>{t.satellites}</div>
        <div style={{ fontSize: 11, opacity: 0.6, marginBottom: 6 }}>{t.satellitesNote}</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-start" }}>
          {result.planetSatellites.map((c, i) => {
            const s = PLANET_COLOR_STYLE[c];
            return (
              <div
                key={i}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 3,
                  border: "1px solid #ddd",
                  borderRadius: 8,
                  padding: "6px 8px",
                  minWidth: 44,
                }}
              >
                <span style={{ fontSize: 11, fontWeight: 700, opacity: 0.6 }}>{i + 1}</span>
                <span
                  title={lang === "ja" ? s.ja : s.en}
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: "50%",
                    background: s.bg,
                    border: "1px solid #999",
                  }}
                />
                <span style={{ fontSize: 11 }}>{lang === "ja" ? s.ja : s.en}</span>
              </div>
            );
          })}
        </div>
      </section>
      ) : null}
          </>
        }
        left={
          <>
          {/* 狭い幅は 候補 / 詳細 / 条件 のタブ（Map と同型。2026-10-16）。広い幅は 3 節を縦に並べる */}
          {isNarrow ? (
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              {(["candidates", "detail", "conditions"] as const).map((tab) => {
                const on = narrowTab === tab;
                const label = tab === "candidates" ? t.tabCandidates : tab === "detail" ? t.tabDetail : t.tabConditions;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => selectNarrowTab(tab)}
                    style={{
                      padding: "4px 12px",
                      fontSize: 13,
                      fontWeight: 700,
                      borderRadius: 8,
                      border: "1px solid " + (on ? "#4453ff" : "#ccc"),
                      background: on ? "#eef0ff" : "#fff",
                      color: on ? "#2733cc" : "#333",
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* ---------- 候補（検索 ＋ 候補一覧） ---------- */}
          <section style={{ display: isNarrow && narrowTab !== "candidates" ? "none" : undefined }}>
            <SectionTitle>{t.candidatesTitle}</SectionTitle>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 4 }}>
              <div style={{ fontWeight: 700 }}>{t.bulkTitle}</div>
              <div style={{ fontSize: 11, opacity: 0.6 }}>{t.bulkNote}</div>
            </div>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 12 }}>
              <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span>{t.bulkCriterion}</span>
                <select
                  value={bulkCriterion}
                  onChange={(e) => changeBulkCriterion(e.target.value as BulkCriterion)}
                  style={{ padding: "3px 6px" }}
                >
                  {BULK_CRITERIA.map((c) => (
                    <option key={c} value={c}>
                      {c === "topBalance" ? t.critTopBalance : t.critNeutralBalance}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span>{t.bulkTrials}</span>
                <input
                  type="number"
                  min={1}
                  max={BULK_TRIALS_MAX}
                  value={bulkTrials}
                  onChange={(e) => changeBulkTrials(Number(e.target.value))}
                  style={{ width: 80, padding: "3px 6px" }}
                />
              </label>
              <button
                onClick={handleBulkSearch}
                style={{
                  padding: "4px 12px",
                  fontWeight: 700,
                  ...(bulkBusy ? { background: "#eef0ff", border: "1px solid #4453ff", color: "#2733cc" } : {}),
                }}
              >
                {bulkBusy ? t.bulkStop : t.bulkRun}
              </button>
              {bulkBusy ? (
                <span style={{ opacity: 0.7 }}>
                  {bulkDone}/{bulkTotal}
                  {bulkMode ? ` [${bulkMode}]` : ""}
                </span>
              ) : bulkRows.length > 0 ? (
                <button onClick={handleBulkClear} style={{ padding: "4px 10px", fontSize: 12 }}>
                  {t.bulkClear}
                </button>
              ) : null}
            </div>

            {/* 候補一覧: 検索の上位 ＋ 保存（一覧 / 使用済み） */}
            <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 8, marginBottom: 4, flexWrap: "wrap" }}>
              <div style={{ fontSize: 11, opacity: 0.6 }}>{t.candidatesNote}</div>
              <div style={{ marginLeft: "auto", display: "flex", gap: 6, fontSize: 12 }}>
                {(["active", "used"] as const).map((v) => {
                  const count = candidateRows.filter((r) => (v === "used") === !!r.saved?.used).length;
                  return (
                    <button
                      key={v}
                      onClick={() => setSavedView(v)}
                      style={{
                        padding: "3px 10px",
                        fontWeight: savedView === v ? 700 : 400,
                        background: savedView === v ? "#e8f0fe" : undefined,
                      }}
                    >
                      {v === "active" ? t.savedViewActive : t.savedViewUsed} ({count})
                    </button>
                  );
                })}
              </div>
            </div>
            {(() => {
              const rows = candidateRows.filter((r) => (savedView === "used") === !!r.saved?.used);
              if (rows.length === 0) {
                return (
                  <div style={{ fontSize: 12, opacity: 0.6 }}>
                    {savedView === "used" ? t.savedEmptyUsed : bulkBusy ? "" : t.bulkEmpty}
                  </div>
                );
              }
              return (
                <div style={{ overflowX: "auto", border: T.borderSoft, borderRadius: T.radius }}>
                  <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 12 }}>
                    <thead>
                      <tr>
                        <th style={bulkTh}>#</th>
                        <th style={{ ...bulkTh, textAlign: "left" }}>{t.seed}</th>
                        <th style={bulkTh}>{t.bulkScore}</th>
                        <th style={{ ...bulkTh, textAlign: "left" }}>{t.bulkTopFactions}</th>
                        <th style={bulkTh}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r, i) => {
                        const isCurrent = setupHistoryId(r.input) === currentId;
                        return (
                          <tr
                            key={r.seed}
                            onClick={() => {
                              setSeed(r.seed);
                              if (isNarrow) selectNarrowTab("detail");
                            }}
                            title={t.restoreHint}
                            style={{
                              cursor: "pointer",
                              background: isCurrent ? "#eef6ff" : undefined,
                              borderTop: "1px solid #eee",
                            }}
                          >
                            <td style={{ ...bulkTd, textAlign: "center", opacity: 0.6 }}>{i + 1}</td>
                            <td style={{ ...bulkTd, fontFamily: "monospace", fontWeight: isCurrent ? 700 : 400, whiteSpace: "nowrap" }}>
                              {r.saved?.pinned ? <span title={t.pin}>📌 </span> : null}
                              {r.seed}
                              {isCurrent ? <span style={{ color: "#3467c4", fontWeight: 700, marginLeft: 6, fontFamily: "inherit" }}>{t.currentBadge}</span> : null}
                            </td>
                            <td style={{ ...bulkTd, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                              {Number.isFinite(r.score) ? Math.round(r.score * 100) / 100 : "—"}
                            </td>
                            <td style={bulkTd}>
                              <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                                {r.top.map((f) => (
                                  <span
                                    key={f.id}
                                    title={`${lang === "ja" ? f.labelJa : f.labelEn} ${Math.round(f.score)}`}
                                    style={{
                                      background: factionHomeBg(f.color),
                                      border: "1px solid rgba(0,0,0,0.15)",
                                      borderRadius: 4,
                                      padding: "0 5px",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    {lang === "ja" ? f.labelJa : f.labelEn}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td style={{ ...bulkTd, textAlign: "right" }}>
                              <div style={{ display: "flex", gap: 4, justifyContent: "flex-end", flexWrap: "wrap" }}>
                                {r.saved ? null : (
                                  <button onClick={(e) => { e.stopPropagation(); void saveRow(r.input); }} style={{ fontSize: 11 }}>
                                    {t.bulkRecord}
                                  </button>
                                )}
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    copyText(setupShareUrl(r.input));
                                    setSharedCopiedId(r.seed);
                                    window.setTimeout(() => setSharedCopiedId((v) => (v === r.seed ? null : v)), 2000);
                                  }}
                                  style={{ fontSize: 11 }}
                                >
                                  {sharedCopiedId === r.seed ? t.shareCopied : t.shareRow}
                                </button>
                                <button onClick={(e) => { e.stopPropagation(); toggleRowPinned(r.input, r.saved); }} style={{ fontSize: 11 }}>
                                  {r.saved?.pinned ? t.unpin : t.pin}
                                </button>
                                <button onClick={(e) => { e.stopPropagation(); toggleRowUsed(r.input, r.saved); }} style={{ fontSize: 11 }}>
                                  {r.saved?.used ? t.unmarkUsed : t.markUsed}
                                </button>
                                <button onClick={(e) => { e.stopPropagation(); deleteRow(r.seed, r.input, r.saved); }} style={{ fontSize: 11 }}>
                                  {t.deleteRow}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </section>

          {/* ---------- 詳細（種族別の評価表） ---------- */}
          <section style={{ display: isNarrow && narrowTab !== "detail" ? "none" : undefined }}>
            <SectionTitle>{t.detailTitle}</SectionTitle>
            <FactionEvalPanel
              result={result}
              weights={evalWeights}
              onChangeWeight={changeEvalWeight}
              onResetWeights={resetEvalWeights}
              lang={lang}
              lf={lf}
              players={players}
              topK={sharedTopK}
              onMark={onMark}
              activeSources={activeSources}
              hideWeights
            />
          </section>

          {/* ---------- 条件（シード・保存済み条件・評価指数） ---------- */}
          <section style={{ display: isNarrow && narrowTab !== "conditions" ? "none" : "flex", flexDirection: "column", gap: T.gap }}>
            <SectionTitle>{t.searchConds}</SectionTitle>
            <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
              {/* 人数・拡張(基本版/LF)・言語は共通バー（GlobalBar）へ移動 */}
              <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span>{t.seed}</span>
                <input value={seed} onChange={(e) => setSeed(e.target.value)} style={{ width: 140, padding: "4px 6px" }} />
              </label>
              <button onClick={handleRoll} style={{ padding: "4px 10px", fontWeight: 700 }}>
                {t.randomSeed}
              </button>
              <button onClick={handleRecordCurrent} style={{ padding: "4px 10px", fontSize: 12 }}>
                {t.recordCurrent}
              </button>
            </div>
            <div style={{ fontSize: 11, opacity: 0.6 }}>{t.tileRulesHint}</div>

            {/* 保存済み条件（Map と同じ操作。条件ごとに候補が分かれる） */}
            <ConditionProfilesPanel
              profiles={profiles}
              currentKey={conditionKey}
              lang={lang}
              summarize={summarizeCondition}
              isDefaultParams={isDefaultParams}
              blocked={dbBlocked}
              onApply={applyProfile}
              onRename={(key, name) => {
                const p = profiles.find((x) => x.key === key);
                if (!p) return;
                void upsertConditionProfile(STORE_SETUP_PROFILES, p.params, { name }).then(refreshProfiles);
              }}
              onDeleteMeta={(key) => {
                void deleteConditionProfile(STORE_SETUP_PROFILES, key).then(refreshProfiles);
              }}
              onDeleteAll={(key) => {
                const p = profiles.find((x) => x.key === key);
                const su = (p?.params as any)?.setup ?? null;
                void (async () => {
                  if (su) {
                    const ck = setupConditionKey({ ...su, seed: "" } as BuildSetupInput);
                    await deleteSetupsByCondition(ck);
                    // 検索のランキングも同じ条件バケツに属するので一緒に消す。
                    await deleteRankingByCondition(ck);
                    if (ck === bucketKey) setBulkRows([]);
                  }
                  await deleteConditionProfile(STORE_SETUP_PROFILES, key);
                  setSaved(await listSavedSetups());
                  await refreshProfiles();
                })();
              }}
              onResetDefaults={resetConditions}
            />

            {/* 評価指数（Map の「条件」と同じく条件の節に置く。2026-10-16） */}
            <SetupWeightInputs
              weights={evalWeights}
              onChange={changeEvalWeight}
              onReset={resetEvalWeights}
              lang={lang}
              lf={lf}
            />
          </section>
          </>
        }
      />
    </PageBody>
    </>
  );
}
