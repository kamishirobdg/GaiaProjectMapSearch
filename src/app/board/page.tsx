"use client";

import * as React from "react";
import { MapBoardViewer, type PlacementItem as ViewerPlacementItem } from "@/components/MapBoardViewer";
import GlobalBar from "@/components/GlobalBar";
import ConditionBar from "@/components/ConditionBar";
import { FACTIONS } from "@/gaia/eval/factionWeights";
import {
  bindMapToActiveProfile,
  createSearchProfile,
  DEFAULT_PROFILE_NAME,
  factionPrefFromColorPref,
  readActiveProfileId,
  readSearchProfiles,
  sanitizeFactionPref,
  updateSearchProfile,
  useSearchProfiles,
  type SearchProfileMap,
} from "@/lib/searchProfiles";
import {
  readSharedExpansion,
  readSharedPlayers,
  resetStaleEvalScaleStorage,
  writeSharedExpansion,
  writeSharedPlayers,
  type Expansion,
  readSharedMapSize,
  writeSharedMapSize,
  type MapSize,
} from "@/lib/sharedSettings";

import { TEMPLATE_3P_LOSTFLEET } from "@/gaia/data/templates/3p_lostFleet";
import { TEMPLATE_4P_LOSTFLEET } from "@/gaia/data/templates/4p_lostFleet";
import { TEMPLATE_BASE_34P } from "@/gaia/data/templates/base_34p";
import { TEMPLATE_BASE_3P_8, TEMPLATE_BASE_3P_9 } from "@/gaia/data/templates/base_3p_small";
import { baseTemplateIdFor, isBaseTemplateId, mapSizeOfTemplateId, templateLabel } from "@/gaia/templates/baseVariants";
import { topKOf } from "@/gaia/eval/factionEval";
import { useSharedTopK } from "@/lib/useSharedTopK";

import {
  buildSectorImgById,
  getAllSectors,
  IMG_OFFSET_BY_SLOT,
  ROT_OFFSETS_BY_SLOT,
} from "@/gaia/board/viewerAssets";

import { buildSectorLookup } from "@/gaia/board/previewBoard";
import { buildLogicalMapFromPlacement } from "@/gaia/logicalMap/buildLogicalMap";
import { extractForEval } from "@/gaia/eval/extractForEval";
import { evaluateSoft } from "@/gaia/eval/evaluateSoft";

import { makeSearchPlacementFromSeed } from "@/gaia/ssot/searchPlacementConfig";
import { computePlacementHash, encodePlacementToken, decodePlacementToken } from "@/gaia/ssot/placementHash";


// Clipboard helper (safe fallback)
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Fallback for older browsers / non-secure contexts
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    ta.style.top = "-9999px";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      document.execCommand("copy");
    } finally {
      document.body.removeChild(ta);
    }
  }
}

import {
  type RankedResult,
  type PersistedCandidate,
  type PersistedProfile,
  type MergeResult,
  SEARCH_ALGO_VERSION,
  EVAL_VERSION,
  LAST_APPLIED_SEARCHKEY,
  stableStringify,
  sha256Hex,
  toRankedResult,
  mergeCandidates,
  loadFromDb,
  saveMergeToDb,
  loadProfilesFromDb,
  loadProfilesByBaseKeyRaw,
  upsertProfileToDb,
  deleteProfileOnlyFromDb,
  deleteProfileAndAllMapsFromDb,
  openDb,
  idbGetByKey,
  idbGetAllByIndex,
  idbPutAll,
  idbGetAllFromStore,
  idbClearStore,
  idbDeleteByIds,
  STORE_CANDIDATES,
  STORE_PROFILES,
  slimEvaluation,
  readMapCapacity,
  LS_MAP_CAPACITY,
  MAP_CAPACITY_DEFAULT,
  MAP_CAPACITY_MIN,
  MAP_CAPACITY_MAX,
  SEARCH_RESULT_KEEP_MAX,
} from "./persistence";

/** 検索を始めた時点の条件（保存先のバケツとプロファイルの中身。2026-12-10） */
type SearchSaveCtx = {
  key: string;
  params: unknown;
  paramsRaw: string;
  baseKeyRaw: string;
  templateId: string;
  keepTop: number;
  capacity: number;
};

import { UI_TEXT, type Lang, type UiKey } from "./uiText";
import { helpContent, type HelpKey } from "./helpText";
import { HelpPopover, HELP_LABELS } from "@/components/ui/HelpPopover";
import { ColorBreakdownTable, PLANET_ORDER, PLANET_LABEL_JA, PLANET_INPUT_BG, EXTRA_INPUT_BG, fmt0, axisMarkers, type BreakdownMarker, type MarkAxis, type PlanetTypeKey } from "./BreakdownTable";
import { SHIP_LABEL } from "@/gaia/setup/types";

function parseSeedStart(seed: string): number {
  const n = parseInt(seed, 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/** Randomize the search seedStart so that repeated runs explore different neighborhoods. */
function makeRandomSeedStart(): number {
  // 1..(2^31-1) — keep it safe for typical LCG / int32-based generators.
  try {
    const c: any = (globalThis as any).crypto;
    if (c && typeof c.getRandomValues === "function") {
      const a = new Uint32Array(1);
      c.getRandomValues(a);
      const v = a[0] >>> 0;
      return (v % 2147483647) + 1;
    }
  } catch {}
  return Math.floor(Math.random() * 2147483647) + 1;
}


function nextFrame() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

function useIsNarrow(px: number) {
  const [narrow, setNarrow] = React.useState(false);
  React.useEffect(() => {
    const on = () => setNarrow(window.innerWidth < px);
    on();
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [px]);
  return narrow;
}

/**
 * ホバーヒント付きラベル（⑤ UI文言改善、2026-07-24）。
 * title のネイティブツールチップ＋点線下線で「ヒントがある」ことを示す。
 * 用語集パネルはこの各所ツールチップに置き換えた（承認済み指摘）。
 */
function Hint({ label, tip }: { label: React.ReactNode; tip: string }) {
  return (
    <span title={tip} style={{ borderBottom: "1px dotted #999", cursor: "help" }}>
      {label}
    </span>
  );
}

/**
 * 項目の横の「?」（タップ／クリック／ホバーで小窓。2026-10-15 ユーザー確定 1-(a)）。
 * 文言は helpText.ts（何を測るか／既定値の根拠／設計ノートの節）。title ツールチップは置き換えて外す。
 */
function Help({ k, lang }: { k: HelpKey; lang: Lang }) {
  return <HelpPopover content={helpContent(k, lang)} labels={HELP_LABELS[lang]} />;
}

/** sector image helper (UI only) は @/gaia/board/viewerAssets へ抽出済み（一覧タブと共用） */

function getBreakdown(r: any) {
  if (!r) return null;
  return r?.evaluation?.breakdown ?? null;
}

function sumCounts(obj: any): number {
  if (!obj || typeof obj !== "object") return 0;
  return Object.values(obj).reduce((acc: number, v: any) => acc + (Number(v) || 0), 0);
}

import { runSearchOffThread } from "./searchRunner";

/**
 * 欠けマス罰点の入力欄の単位（2026-10-05 ユーザー要望: 微調整のとき小数を避けたい）。
 * 内部値 wRimGap は「欠けマス1つあたり」（既定 0.5）で、評価・検索キー・保存はこのまま。
 * 画面ではその10倍＝「欠けマス10個あたり」＝最外周の角（欠け10）の惑星1つぶんの罰点を
 * 整数で見せる（既定 5。辺（欠け7）は 3.5、外周（欠け3前後）は 1.5 に相当）。
 * 整数 n を n / 10 にするだけなので、0.1〜0.9 は JS の数値として一意で、キーの揺れは出ない。
 */
const RIM_GAP_INPUT_SCALE = 10;
const rimGapToInput = (w: number): number => Math.round((Number(w) || 0) * RIM_GAP_INPUT_SCALE);
const rimGapFromInput = (n: unknown): number => Math.max(0, Math.round(Number(n) || 0)) / RIM_GAP_INPUT_SCALE;

/**
 * 検索条件の既定値（SSOT）。useState の初期値と「既定値で新規」で共用する。
 * ここだけを直せば両方に効く（片方だけ古い値が残る事故を防ぐ）。2026-07-30。
 */
const DEFAULT_CONDITIONS = {
  // hard
  outerSameColorMax: 1,
  centerMode: "NONE" as "NONE" | "CENTER_7_9" | "CENTER_8" | "CENTER_7_8",
  maxConnectedPlanets: 0,
  h5IncludeScouts: false,
  // soft（各軸が全体に占める割合を実測して決めた。2026-07-30 ユーザー確定。
  // 当時の影響力の順は 船接触 > 船星系 > ガイア > 星系 > 最外周 > 外周。
  // 実測 3p_lostFleet/24盤面: 31.2% / 27.0% / 23.4% / 13.9% / 3.3% / 1.2%。
  // ガイア近接・星系は eval_v7 で廃止、船接触・船星系・端の罰点は「状況の値」として固有値 10 に足される）
  //
  // 2026-07-31: 評価値の桁をゲームの得点と揃える（色ごとの評価値が100前後、
  // Map と Setup を足して200前後）。小数は評価側で丸めて消してある —— 星系だけは
  // 次元横断を0.5で数えるので、色ごとの合計を丸めている（evaluateSoft 参照）。
  // wFactionPref と wImbalance は「種族・色ごとの合計に掛ける係数」なので、
  // ここのスケールを変えても触らない（totals が変われば寄与も自動で追随する）。
  //
  // 2026-10-04（eval_v4）: 端の罰点を 最外周 −3 / 外周 −1 から「欠けマス × w」へ。
  // 惑星から距離2以内の18マスのうち盤面に無いマス1つにつき w 点を引く。旧の −3/−1 は
  // w ≈ 0.4 に相当し、0.5 は現行よりわずかに強く角が辺より重い（設計ノート 2.8 の実測:
  // 影響は基本版 9.9% ≫ LF 1.0%、並びの相関 0.999 / 0.975）。
  // 入力欄は RIM_GAP_INPUT_SCALE 倍の整数で見せる（下）。内部値と保存キーはこの値のまま。
  wRimGap: 0.5,
  wScout: 10,
  wScoutCore: 4,
  wScoutShips: [10, 10, 10, 10] as number[],
  wScoutCoreShips: [3, 3, 3, 3] as number[],
  scoutCoreAttribBest: false,
  scoutRadius: 3,
  // eval_v6 までの「ガイア距離 1〜3（5 / 8 / 3）」「星系（1）」「LF でガイア・星系を有効化」は
  // eval_v7（2026-10-07、全惑星を同一の式で）で廃止。固有値は定数（reachCost.ts の UNIFIED_VALUE）で
  // 評価指数にはしない（桁の基準なので）。
  // 種族優遇/冷遇の強さ（eval_v8 までは色優遇 wColorPref）。pref（±）に掛ける係数で、pref の目盛りの意味を決める。
  //
  // 2026-07-31: 3 → 25。実測（当時の scripts/measure_color_pref.ts、4p_lostFleet 300盤面。色優遇の廃止で削除済み）で
  // 「偏り項スコアの振れ幅（上位10%と下位10%の差）1747」に対し
  // 「色の評価値の振れ幅（同）67」。優遇項の振れ幅は wColorPref × pref × 67 なので、
  // 3 のままだと pref=2 で偏り項の0.2倍しか効かず、実用域が10〜20になっていた。
  // 25 にすると pref=1 でほぼ互角、2 で優遇が主導、5 で実質その色だけで決まる
  // ―― 入力欄の目盛りと体感が一致する（helpText.ts の colorPreference / wColorPref の文言はこの実測に基づく）。
  // eval_v9（2026-10-17）からは掛け先が種族ごとの値（wFactionPref）。係数は据え置き。2026-10-22 に再測
  // （_probe_faction_pref.ts MODE=map SHAPE=linear: 優遇 1 で優遇種族の上位 K 入り 34% → 63%、偏り項の幅の 15%）。
  // eval_v10（2026-10-27 ユーザー指示「優遇の意味をそろえる」）から Pair / Setup と同じ「上位 K（人数＋2、種族で数える）に
  // 届かない分だけ減点」。係数は 25 → 50（_probe_faction_pref.ts MODE=map: 優遇 1 で上位 K 入り 4人LF 62%・3人LF 54%・
  // 基本版 70%、偏り項の幅に対する損失 12% / 8% / 6%。Pair の 0.2 × 1 の 61% と揃う）。
  wFactionPref: 50,
  pref: 0,
  // 保持件数
  keepTop: 20,
};



// タブ遷移時の「デフォルト→復元」ちらつきを消すため、共有選択の復元は
// paint 前に走る layout effect で行う（SSRでは useEffect にフォールバック）。2026-07-24。
const useIsoLayoutEffect = typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect;

// 評価指数の各セル（薄い背景色のテーブル状。ユーザー要望 2026-07-24）。
const EVAL_CELL: React.CSSProperties = {
  display: "flex",
  gap: 6,
  alignItems: "center",
  justifyContent: "space-between",
  background: "#f2f5f9",
  border: "1px solid rgba(0,0,0,0.12)",
  borderRadius: 6,
  padding: "4px 8px",
  fontSize: 12,
};

/** ---------- main ---------- */

export default function BoardPage() {
  // language toggle (persist)
  // language toggle (persist)
// IMPORTANT: avoid hydration mismatch by not reading localStorage in the initial render.
const [lang, setLang] = React.useState<Lang>("ja");

// load persisted language on mount (client only)
React.useEffect(() => {
  // 旧スケールの評価指数・結果を捨てる（読む前に1回。2026-07-31）
  resetStaleEvalScaleStorage();
  try {
    const v = localStorage.getItem("gaia_ui_lang");
    if (v === "ja" || v === "en") setLang(v as Lang);
  } catch {}
}, []);

// persist language（書き込みは操作ハンドラだけ。復元 effect と書き込み effect の併用は Strict Mode で既定値が上書きされる。見直し M8）
const changeLang = React.useCallback((l: Lang) => {
  setLang(l);
  try {
    localStorage.setItem("gaia_ui_lang", l);
  } catch {}
}, []);

const isNarrow = useIsNarrow(1180);

// マップのドラッグ/パンは常時無効（誤操作のデメリットが上回るため固定表示、
// ユーザー要望 2026-07-24）。ズームは「マップ調整」ツールバーのスライダーで
// 引き続き調整可能。旧モバイル用の「タップで操作/スクロール優先」機構は
// パン無効化に伴い撤去（スクロール横取り自体が起きなくなった）。

// Prevent tiny page scrollbars caused by global margins/viewport rounding.
React.useEffect(() => {
  const docEl = document.documentElement;
  const body = document.body;

  const prev = {
    htmlOverflow: docEl.style.overflow,
    htmlHeight: docEl.style.height,
    bodyOverflow: body.style.overflow,
    bodyHeight: body.style.height,
    bodyMargin: body.style.margin,
    bodyPadding: body.style.padding,
  };

  // Desktop: lock the viewport and rely on internal scroll panes (original behavior).
  // Mobile: allow normal page scrolling (avoid nested scroll areas).
  if (isNarrow) {
    docEl.style.height = "auto";
    docEl.style.overflow = "auto";
    body.style.height = "auto";
    body.style.overflow = "auto";
  } else {
    docEl.style.height = "100%";
    docEl.style.overflow = "hidden";
    body.style.height = "100%";
    body.style.overflow = "hidden";
  }

  body.style.margin = "0";
  body.style.padding = "0";

  return () => {
    docEl.style.overflow = prev.htmlOverflow;
    docEl.style.height = prev.htmlHeight;
    body.style.overflow = prev.bodyOverflow;
    body.style.height = prev.bodyHeight;
    body.style.margin = prev.bodyMargin;
    body.style.padding = prev.bodyPadding;
  };
}, [isNarrow]);


  const t = React.useCallback((k: UiKey) => UI_TEXT[lang][k], [lang]);

  const [which, setWhich] = React.useState<"3p" | "4p" | "base">("3p");
  const isBase = which === "base";

  // --- Shared players/expansion (same localStorage keys as the Setup tab) ---
  // The map template is DERIVED from them: Lost Fleet 3p/4p and base 3/4p
  // (base_34p is shared by 3 and 4 players), so any other combination leaves
  // the search disabled (no message, per spec).
  const [players, setPlayers] = React.useState<number>(3);
  const [expansion, setExpansion] = React.useState<Expansion>("lostFleet");
  const mapSupported = (players === 3 || players === 4);
  // 盤面の大きさ（基本版 3 人の縮小盤、2026-10-27。共有設定 gaia_shared_map_size）。基本版 3 人のときだけ効く
  const [mapSize, setMapSize] = React.useState<MapSize>("full");
  const template = React.useMemo(() => {
    if (which !== "base") return which === "3p" ? TEMPLATE_3P_LOSTFLEET : TEMPLATE_4P_LOSTFLEET;
    const id = baseTemplateIdFor(players, mapSize);
    return id === "base_3p_9" ? TEMPLATE_BASE_3P_9 : id === "base_3p_8" ? TEMPLATE_BASE_3P_8 : TEMPLATE_BASE_34P;
  }, [which, players, mapSize]);
  // 共通バーの操作ハンドラが「盤面が変わるか」を判定するための最新値（templateIdRef は templateId の memo の直後で更新）
  const mapSizeRef = React.useRef<MapSize>(mapSize);
  mapSizeRef.current = mapSize;
  const templateIdRef = React.useRef<string>("");

  // 基本版の配置方法（p19 方法1/2/3）。検索キーに含める（base のみ）。
  // localStorage 書込みはハンドラのみ（復元effectとの併用禁止ルール）。
  const [placementMethod, setPlacementMethod] = React.useState<1 | 2 | 3>(1);
  // 盤面の表示モード（画像／番号+向き）。List と localStorage キーを共有する。
  const [tileMode, setTileMode] = React.useState<"image" | "schematic">("image");
  React.useEffect(() => {
    try {
      const v = Number(localStorage.getItem("gaia_search_placement_method"));
      if (v === 1 || v === 2 || v === 3) setPlacementMethod(v);
      const m = localStorage.getItem("gaia_tile_mode");
      if (m === "image" || m === "schematic") setTileMode(m);
    } catch {}
  }, []);

  // 共有リンク・「Mapで開く」で復元した盤面（?h=）。検索結果を選ぶ・テンプレートを切り替える・検索が結果を出すと外す
  // （残すと盤面だけ共有の盤面のまま、内訳表や選択が別の盤面を指していた。見直し M4）
  const [placementOverride, setPlacementOverride] = React.useState<any[] | null>(null);
  const resetResultsForTemplateChange = React.useCallback(() => {
    setPlacementOverride(null);
    setSelectedPlacement(null);
    setSelectedSeedLabel(null);
    lastShownResultRef.current = null; // テンプレ切替では表示フォールバックもクリア
    setActiveResults([]);
    setUsedResults([]);
    setProgressCurrent(0);
    setProgressBest(null);
    setHardFailBy({});
  }, []);

  const applySharedSelection = React.useCallback(
    (p: number, e: Expansion) => {
      setPlayers(p);
      setExpansion((prevExp) => {
        if (prevExp !== e) {
          // 拡張切替時は H2 既定値をそのテンプレ向けに再設定
          // （base は惑星密度が高く cap=1 だとほぼ全棄却。実測は
          //   scripts/_probe_base34p_rates.ts、既定値=2 はユーザー確定）
          setOuterSameColorMax(e === "base" ? 2 : 1);
        }
        return e;
      });
      writeSharedPlayers(p);
      writeSharedExpansion(e);
      const newWhich = e === "base" ? "base" : p === 4 ? "4p" : "3p";
      // 盤面（テンプレート）で比べる。which だけだと基本版の縮小盤（3 人）↔ 通常盤（4 人）の切替で初期化されなかった（見直し M10）
      const newTid = e === "base" ? baseTemplateIdFor(p, mapSizeRef.current) : p === 4 ? "4p_lostFleet" : "3p_lostFleet";
      if (newTid !== templateIdRef.current) resetResultsForTemplateChange();
      setWhich(newWhich);
    },
    [resetResultsForTemplateChange]
  );
  /** 盤面の大きさの選択（共通バー。基本版 3 人の縮小盤） */
  const applyMapSize = React.useCallback(
    (size: MapSize) => {
      setMapSize((prev) => {
        if (prev !== size) resetResultsForTemplateChange();
        return size;
      });
      writeSharedMapSize(size);
    },
    [resetResultsForTemplateChange]
  );

  // Restore the shared selection on mount (results are still empty here, so
  // no reset side effects matter). paint 前に走らせてタブ遷移時のちらつきを防ぐ。
  useIsoLayoutEffect(() => {
    const p = readSharedPlayers();
    const e = readSharedExpansion();
    if (p) setPlayers(p);
    if (e) setExpansion(e);
    setMapSize(readSharedMapSize());
    const eff = e ?? "lostFleet";
    const pp = p ?? 3;
    if (eff === "base") {
      setWhich("base");
      setOuterSameColorMax(2);
    } else if (eff === "lostFleet" && pp === 4) setWhich("4p");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const centerModeOptions = React.useMemo(() => {
    if (which === "base") {
      // base: H4 は構造的に不要（方法1/2が内側配置を保証、方法3は自由が仕様）。UI非表示。
      return [{ value: "NONE", label: "None" }] as const;
    }
    if (which === "4p") {
      return [
        { value: "NONE", label: "None" },
        { value: "CENTER_7_8", label: "CENTER-2" },
      ] as const;
    }

    return [
      { value: "NONE", label: "None" },
      { value: "CENTER_7_9", label: "CENTER-3" },
      { value: "CENTER_8", label: "CENTER-1" },
    ] as const;
  }, [which]);
  
  const [seed, setSeed] = React.useState("0");

  type SeedMode = "random" | "fixed";

// IMPORTANT: avoid hydration mismatch by not reading localStorage in the initial render.
const [seedMode, setSeedMode] = React.useState<SeedMode>("random");

// load persisted seed mode on mount (client only)
React.useEffect(() => {
  try {
    const v = localStorage.getItem("gaia_search_seed_mode");
    if (v === "fixed" || v === "random") setSeedMode(v as SeedMode);
  } catch {}
}, []);

// 種のモードは画面から変えないので書き込まない（書き込み effect は復元前の既定値で上書きし得た。見直し M8）



  const [showImportExport, setShowImportExport] = React.useState(false);
  // マップ調整ツールバーは不要になったため常時非表示（2026-07-24 ユーザー要望）。
  const [showSavedConditions, setShowSavedConditions] = React.useState(false);

  /**
   * 狭い幅の結果ペインのタブ（2026-10-10 ユーザー確定 5-(a)）: 候補 / 詳細 / 条件。縦に並べると詳細まで
   * 何度もスクロールが要るので、盤面の下をタブにする。候補の行をタップすると詳細タブへ切り替える
   * （narrowAutoDetail で止められる）。最後のタブと自動切替は localStorage に覚える（書込みは操作ハンドラのみ。
   * 復元は起動時に 1 回。CLAUDE.md「互換の鉄則」）。広い幅のレイアウトは変えない。
   */
  const [narrowTab, setNarrowTab] = React.useState<"candidates" | "detail" | "conditions">("candidates");
  const [narrowAutoDetail, setNarrowAutoDetail] = React.useState(true);
  React.useEffect(() => {
    try {
      const tab = localStorage.getItem("gaia_board_narrow_tab");
      if (tab === "candidates" || tab === "detail" || tab === "conditions") setNarrowTab(tab);
      const auto = localStorage.getItem("gaia_board_narrow_auto_detail");
      if (auto === "0") setNarrowAutoDetail(false);
    } catch {}
  }, []);
  const selectNarrowTab = React.useCallback((tab: "candidates" | "detail" | "conditions") => {
    setNarrowTab(tab);
    try {
      localStorage.setItem("gaia_board_narrow_tab", tab);
    } catch {}
  }, []);
  const [savedProfiles, setSavedProfiles] = React.useState<PersistedProfile[]>([]);

  // Saved-conditions UI
  const [profileQuery, setProfileQuery] = React.useState("");
  const [profileTemplateFilter, setProfileTemplateFilter] = React.useState<string>("");
  const [editingProfileKey, setEditingProfileKey] = React.useState<string | null>(null);
  const [editingProfileName, setEditingProfileName] = React.useState<string>("");

  // ---- Export / Import (replace legacy JSON feature) ----
  type ExportPayloadV1 = {
    format: "gaia_map_cache_export";
    version: 1;
    exportedAt: number;
    profiles: PersistedProfile[];
    candidates: PersistedCandidate[];
  };
  type ImportPreview = {
    ok: boolean;
    exportedAt?: number;
    profiles: number;
    candidates: number;
    searchKeys: number;
    profileConflicts: number; // imported profiles whose searchKey already exists
    candidateConflictsChecked: number; // number of candidates checked for existence
    candidateConflictsFound: number; // how many of checked existed
    fixRankValue: number;
    fixUsedKey: number;
    fixId: number;
    notes?: string[];
    error?: string;
  };



  const [importMode, setImportMode] = React.useState<"merge" | "replace">("merge");
  const [importFile, setImportFile] = React.useState<File | null>(null);
  const [expImpMsg, setExpImpMsg] = React.useState<string | null>(null);
  const [expImpErr, setExpImpErr] = React.useState<string | null>(null);
  const [expImpBusy, setExpImpBusy] = React.useState(false);
  const [importPreview, setImportPreview] = React.useState<ImportPreview | null>(null);
  const [importPreviewObj, setImportPreviewObj] = React.useState<ExportPayloadV1 | null>(null);
  const [importPreviewBusy, setImportPreviewBusy] = React.useState(false);
  const [importReplaceConfirm, setImportReplaceConfirm] = React.useState("");


  function normalizeExportPayload(raw: any): { payload: ExportPayloadV1; fix: { rankValue: number; usedKey: number; id: number } } {
    if (!raw || raw.format !== "gaia_map_cache_export" || raw.version !== 1) {
      throw new Error("Invalid export format/version");
    }
    const profilesIn = Array.isArray(raw.profiles) ? raw.profiles : [];
    const candsIn = Array.isArray(raw.candidates) ? raw.candidates : [];

    const fix = { rankValue: 0, usedKey: 0, id: 0 };

    const profiles: PersistedProfile[] = profilesIn
      .filter((p: any) => p && typeof p.searchKey === "string" && p.searchKey.length > 0)
      .map((p: any) => p as PersistedProfile);

    const candidates: PersistedCandidate[] = candsIn
      .filter((c: any) => c && (typeof c.id === "string" || (typeof c.searchKey === "string" && typeof c.placementHash === "string")))
      .map((c: any) => {
        const cc: any = { ...c };

        if (typeof cc.searchKey !== "string" || !cc.searchKey) {
          if (typeof cc.id === "string" && cc.id.includes(":")) cc.searchKey = String(cc.id.split(":")[0]);
        }
        if (typeof cc.placementHash !== "string" || !cc.placementHash) {
          if (typeof cc.id === "string" && cc.id.includes(":")) cc.placementHash = String(cc.id.split(":").slice(1).join(":"));
        }
        if (typeof cc.id !== "string" || !cc.id) {
          cc.id = `${String(cc.searchKey)}:${String(cc.placementHash)}`;
          fix.id += 1;
        }

        if (typeof cc.used === "boolean") {
          // ok
        } else {
          cc.used = Boolean(cc.usedKey === 1);
        }

        if (cc.usedKey !== 0 && cc.usedKey !== 1) {
          cc.usedKey = cc.used ? 1 : 0;
          fix.usedKey += 1;
        }

        if (typeof cc.rankValue !== "number" || !Number.isFinite(cc.rankValue)) {
          const sc = Number(cc.score) || 0;
          cc.rankValue = -sc; // best first (ascending)
          fix.rankValue += 1;
        }

        return cc as PersistedCandidate;
      });

    const payload: ExportPayloadV1 = {
      format: "gaia_map_cache_export",
      version: 1,
      exportedAt: typeof raw.exportedAt === "number" ? raw.exportedAt : Date.now(),
      profiles,
      candidates,
    };
    return { payload, fix };
  }

  async function countExistingCandidateIds(db: IDBDatabase, ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(STORE_CANDIDATES, "readonly");
      const store = tx.objectStore(STORE_CANDIDATES);
      let found = 0;
      let pending = ids.length;

      for (const id of ids) {
        const req = store.get(id);
        req.onsuccess = () => {
          if (req.result) found += 1;
          pending -= 1;
          if (pending === 0) resolve(found);
        };
        req.onerror = () => {
          pending -= 1;
          if (pending === 0) resolve(found);
        };
      }

      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function buildImportPreview(payload: ExportPayloadV1, fix: { rankValue: number; usedKey: number; id: number }): Promise<ImportPreview> {
    const notes: string[] = [];
    const searchKeys = new Set<string>();
    for (const p of payload.profiles) searchKeys.add(p.searchKey);
    for (const c of payload.candidates) if (typeof c.searchKey === "string") searchKeys.add(c.searchKey);

    const db = await openDb();
    const existingProfiles = await idbGetAllFromStore<PersistedProfile>(db, STORE_PROFILES);
    const existingSet = new Set(existingProfiles.map((p) => p.searchKey));
    const profileConflicts = payload.profiles.reduce((acc, p) => acc + (existingSet.has(p.searchKey) ? 1 : 0), 0);

    const MAX_CHECK = 20000;
    let idsToCheck = payload.candidates.map((c) => c.id).filter((id) => typeof id === "string");
    if (idsToCheck.length > MAX_CHECK) {
      idsToCheck = idsToCheck.slice(0, MAX_CHECK);
      notes.push(t("importTooLargeNote"));
    }
    const candidateConflictsFound = await countExistingCandidateIds(db, idsToCheck);

    return {
      ok: true,
      exportedAt: payload.exportedAt,
      profiles: payload.profiles.length,
      candidates: payload.candidates.length,
      searchKeys: searchKeys.size,
      profileConflicts,
      candidateConflictsChecked: idsToCheck.length,
      candidateConflictsFound,
      fixRankValue: fix.rankValue,
      fixUsedKey: fix.usedKey,
      fixId: fix.id,
      notes: notes.length ? notes : undefined,
    };
  }


  async function buildExportPayload(scope: "all" | "current"): Promise<ExportPayloadV1> {
    const db = await openDb();
    let profiles: PersistedProfile[] = [];
    let candidates: PersistedCandidate[] = [];

    if (scope === "all") {
      profiles = await idbGetAllFromStore<PersistedProfile>(db, STORE_PROFILES);
      candidates = await idbGetAllFromStore<PersistedCandidate>(db, STORE_CANDIDATES);
    } else {
      const p = await idbGetByKey<PersistedProfile>(db, STORE_PROFILES, searchKey);
      profiles = p ? [p] : [];
      // candidates by index searchKey (includes active+used)
      const rng = IDBKeyRange.only(searchKey);
      // bySearchKey index exists
      const rows = await idbGetAllByIndex<PersistedCandidate>(db, STORE_CANDIDATES, "bySearchKey", rng);
      candidates = rows ?? [];
    }

    return {
      format: "gaia_map_cache_export",
      version: 1,
      exportedAt: Date.now(),
      profiles,
      candidates,
    };
  }

  function downloadJson(filename: string, obj: any) {
    const s = JSON.stringify(obj, null, 2);
    const blob = new Blob([s], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function normalizeImportedCandidate(row: any): PersistedCandidate | null {
    if (!row) return null;
    const searchKeyIn = String(row.searchKey ?? "");
    const placementHash = String(row.placementHash ?? "");
    if (!searchKeyIn || !placementHash) return null;

    const used = Boolean(row.used ?? false);
    const usedKey = Number.isFinite(row.usedKey) ? Number(row.usedKey) : used ? 1 : 0;

    const score = Number(row.score ?? 0);
    const rankValue = Number.isFinite(row.rankValue) ? Number(row.rankValue) : -score;

    const seed = String(row.seed ?? "");
    const id = String(row.id ?? `${searchKeyIn}:${placementHash}`);

    const now = Date.now();
    return {
      id,
      searchKey: searchKeyIn,
      placementHash,
      seed,
      score,
      rankValue,
      placement: row.placement ?? [],
      evaluation: slimEvaluation(row.evaluation ?? null),
      used: usedKey === 1,
      usedKey: usedKey === 1 ? 1 : 0,
      usedAt: row.usedAt ? Number(row.usedAt) : undefined,
      createdAt: Number(row.createdAt ?? now),
      updatedAt: Number(row.updatedAt ?? now),
    } as any;
  }

  async function importPayload(payload: ExportPayloadV1, mode: "merge" | "replace") {
    const db = await openDb();

    if (mode === "replace") {
      await idbClearStore(db, STORE_CANDIDATES);
      await idbClearStore(db, STORE_PROFILES);
    }

    // Upsert profiles first (keep existing name if already set)
    const existingProfiles = mode === "replace" ? [] : await idbGetAllFromStore<PersistedProfile>(db, STORE_PROFILES);
    const existingByKey = new Map(existingProfiles.map((p) => [p.searchKey, p]));

    const profilesToPut: PersistedProfile[] = [];
    for (const p of payload.profiles ?? []) {
      const key = String((p as any).searchKey ?? "");
      if (!key) continue;
      const prev = existingByKey.get(key);
      const namePrev = (prev?.name ?? "").trim();
      const nameIn = String((p as any).name ?? "").trim();
      profilesToPut.push({
        ...(prev ?? ({} as any)),
        ...(p as any),
        searchKey: key,
        name: namePrev ? namePrev : nameIn,
        updatedAt: Math.max(Number((p as any).updatedAt ?? 0), Number(prev?.updatedAt ?? 0), Date.now()),
      } as PersistedProfile);
    }
    if (profilesToPut.length) await idbPutAll(db, STORE_PROFILES, profilesToPut);

    // Candidates: merge per searchKey to preserve used / best score and enforce capacityActive per profile.lastTopK
    const bySearch = new Map<string, PersistedCandidate[]>();
    for (const raw of payload.candidates ?? []) {
      const c = normalizeImportedCandidate(raw);
      if (!c) continue;
      // enforce canonical id format
      c.id = `${c.searchKey}:${c.placementHash}`;
      c.searchKey = String(c.searchKey);
      c.placementHash = String(c.placementHash);
      bySearch.set(c.searchKey, (bySearch.get(c.searchKey) ?? []).concat([c]));
    }

    for (const [sk, incoming] of bySearch.entries()) {
      const prof = await idbGetByKey<PersistedProfile>(db, STORE_PROFILES, sk);
      const topKForCap = Number(prof?.lastTopK ?? 0);
      // 容量は Map タブの「保存数」（既定 1000）に揃える。100 固定だと、取り込みのたびに既存の 101 位以下が DB から消えていた
      const cap = Math.max(Number.isFinite(topKForCap) && topKForCap > 0 ? topKForCap : 0, mapCapacity);

      const existing = mode === "replace" ? { active: [] as PersistedCandidate[], used: [] as PersistedCandidate[] } : await loadFromDb(sk, cap);

      const merged = mergeCandidates(sk, existing.active, existing.used, incoming, cap);
      // Delete evicted active ids (capacity shrink)
      if (merged.deletedActiveIds.length) await idbDeleteByIds(db, STORE_CANDIDATES, merged.deletedActiveIds);

      // Persist merged active + used (used is not capped)
      await idbPutAll(db, STORE_CANDIDATES, [...merged.active, ...merged.used]);

      // Update / upsert profile counts
      const now = Date.now();
      const base = prof ?? ({
        searchKey: sk,
        templateId: "",
        params: null,
        paramsRaw: "",
        baseKeyRaw: null,
        algoVersion: "",
        evalVersion: "",
        name: "",
        activeCount: 0,
        usedCount: 0,
        lastTopK: cap,
        updatedAt: now,
      } as any);

      const updatedProfile: PersistedProfile = {
        ...(base as any),
        searchKey: sk,
        activeCount: merged.active.length,
        usedCount: merged.used.length,
        lastTopK: Math.max(Number(base.lastTopK ?? 0), cap),
        updatedAt: now,
      } as any;

      await idbPutAll(db, STORE_PROFILES, [updatedProfile]);
    }
  }

  function LocalExportImportPanel() {
    return (
      <div style={{ border: "1px solid #ddd", borderRadius: 10, padding: 10, marginTop: 8 }}>
        <div style={{ fontWeight: 800, marginBottom: 8 }}>{t("exportImportTitle")}</div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            onClick={async () => {
              try {
                setExpImpErr(null);
                setExpImpMsg(null);
                const payload = await buildExportPayload("all");
                const d = new Date();
                const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
                downloadJson(`gaia_map_cache_all_${ymd}.json`, payload);
                setExpImpMsg(t("exportDone"));
              } catch (e: any) {
                setExpImpErr(`${t("importError")}: ${String(e?.message ?? e)}`);
              }
            }}
          >
            {t("exportAll")}
          </button>

          <button
            onClick={async () => {
              try {
                setExpImpErr(null);
                setExpImpMsg(null);
                const payload = await buildExportPayload("current");
                const d = new Date();
                const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
                downloadJson(`gaia_map_cache_${templateId}_${ymd}.json`, payload);
                setExpImpMsg(t("exportDone"));
              } catch (e: any) {
                setExpImpErr(`${t("importError")}: ${String(e?.message ?? e)}`);
              }
            }}
          >
            {t("exportCurrent")}
          </button>
        </div>

        <div style={{ marginTop: 10, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ fontSize: 12, opacity: 0.85 }}>{t("importMode")}</div>
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12 }}>
            <input type="radio" checked={importMode === "merge"} onChange={() => setImportMode("merge")} />
            {t("importMerge")}
          </label>
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12 }}>
            <input type="radio" checked={importMode === "replace"} onChange={() => setImportMode("replace")} />
            {t("importReplace")}
          </label>
          {importMode === "replace" ? (
            <div style={{ fontSize: 12, color: "#b00" }}>{t("importReplaceWarn")}</div>
          ) : null}
        </div>

        
        <div style={{ marginTop: 8, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <input
            type="file"
            accept="application/json"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setImportFile(f);
              setImportReplaceConfirm("");
              setImportPreview(null);
              setImportPreviewObj(null);
              setExpImpErr(null);
              setExpImpMsg(null);

              if (!f) return;

              void (async () => {
                try {
                  setImportPreviewBusy(true);
                  const txt = await f.text();
                  const raw = JSON.parse(txt);
                  const { payload, fix } = normalizeExportPayload(raw);
                  setImportPreviewObj(payload);
                  const prev = await buildImportPreview(payload, fix);
                  setImportPreview(prev);
                } catch (e: any) {
                  setImportPreview({ ok: false, profiles: 0, candidates: 0, searchKeys: 0, profileConflicts: 0, candidateConflictsChecked: 0, candidateConflictsFound: 0, fixRankValue: 0, fixUsedKey: 0, fixId: 0, error: String(e?.message ?? e) });
                } finally {
                  setImportPreviewBusy(false);
                }
              })();
            }}
          />

          {importMode === "replace" ? (
            <input
              value={importReplaceConfirm}
              onChange={(e) => setImportReplaceConfirm(e.target.value)}
              placeholder="DELETE"
              style={{ width: 210 }}
            />
          ) : null}

          <button
            disabled={
              !importPreviewObj ||
              !importPreview ||
              !importPreview.ok ||
              expImpBusy ||
              importPreviewBusy ||
              (importMode === "replace" && importReplaceConfirm !== "DELETE")
            }
            onClick={async () => {
              if (!importPreviewObj) return;
              try {
                setExpImpBusy(true);
                setExpImpErr(null);
                setExpImpMsg(null);

                if (importMode === "replace") {
                  const ok = window.confirm(t("importReplaceWarn"));
                  if (!ok) return;
                }

                await importPayload(importPreviewObj as ExportPayloadV1, importMode);

                // Reload current key state（一覧の表示と ref も更新する。以前は表示が古いまま、条件が無いと
                // ここで return してプロファイルの読み直しと完了の表示まで飛ばしていた。見直し M12）
                try {
                  if (searchKey) {
                    const loaded = await loadFromDb(searchKey, capacityActive);
                    setActivePersisted(loaded.active);
                    setUsedPersisted(loaded.used);
                    activePersistedRef.current = loaded.active;
                    usedPersistedRef.current = loaded.used;
                    setActiveResults(loaded.active.map(toRankedResult));
                    setUsedResults(loaded.used.map(toRankedResult));
                  }
                } catch {}
                try {
                  const ps = await loadProfilesFromDb(200);
                  setSavedProfiles(ps);
                } catch {}

                setExpImpMsg(t("importDone"));
              } catch (e: any) {
                setExpImpErr(`${t("importError")}: ${String(e?.message ?? e)}`);
              } finally {
                setExpImpBusy(false);
              }
            }}
          >
            {t("importRun")}
          </button>
        </div>

        {importPreviewBusy ? (
          <div style={{ marginTop: 8, fontSize: 12, opacity: 0.8 }}>...</div>
        ) : null}

        {importPreview ? (
          <div style={{ marginTop: 8, padding: 8, borderRadius: 8, border: "1px solid #ddd", background: importPreview.ok ? "#f8fff8" : "#fff8f8" }}>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <div style={{ fontWeight: 800 }}>{t("importPreviewTitle")}</div>
              <div style={{ fontSize: 12, color: importPreview.ok ? "#080" : "#b00" }}>
                {importPreview.ok ? t("importPreviewValid") : t("importPreviewInvalid")}
              </div>
              {typeof importPreview.exportedAt === "number" ? (
                <div style={{ fontSize: 12, opacity: 0.85 }}>
                  {t("importPreviewExportedAt")}: <span style={{ fontFamily: "monospace" }}>{new Date(importPreview.exportedAt).toISOString()}</span>
                </div>
              ) : null}
            </div>

            {importPreview.error ? (
              <div style={{ marginTop: 6, fontSize: 12, color: "#b00" }}>{importPreview.error}</div>
            ) : (
              <div style={{ marginTop: 6, display: "flex", gap: 14, flexWrap: "wrap", fontSize: 12, opacity: 0.9 }}>
                <div>
                  {t("importPreviewProfiles")}: <b>{importPreview.profiles}</b>
                </div>
                <div>
                  {t("importPreviewCandidates")}: <b>{importPreview.candidates}</b>
                </div>
                <div>
                  {t("importPreviewSearchKeys")}: <b>{importPreview.searchKeys}</b>
                </div>
                <div>
                  {t("importPreviewProfileConflicts")}: <b>{importPreview.profileConflicts}</b>
                </div>
                <div>
                  {t("importPreviewCandidateConflicts")}: <b>{importPreview.candidateConflictsFound}</b> / {importPreview.candidateConflictsChecked}
                </div>
              </div>
            )}

            {importPreview.ok ? (
              <div style={{ marginTop: 6, fontSize: 12, opacity: 0.9 }}>
                {t("importPreviewFixups")}: {t("importPreviewFixupsRank")}={importPreview.fixRankValue}, {t("importPreviewFixupsUsedKey")}={importPreview.fixUsedKey},{" "}
                {t("importPreviewFixupsId")}={importPreview.fixId}
              </div>
            ) : null}

            {importMode === "replace" ? (
              <div style={{ marginTop: 6, fontSize: 12, color: "#b00" }}>
                {t("importReplaceConfirmLabel")}
              </div>
            ) : null}

            {importPreview.notes && importPreview.notes.length ? (
              <ul style={{ marginTop: 6, marginBottom: 0, paddingLeft: 18, fontSize: 12, opacity: 0.9 }}>
                {importPreview.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}


        {expImpMsg ? <div style={{ marginTop: 8, fontSize: 12, color: "#060" }}>{expImpMsg}</div> : null}
        {expImpErr ? <div style={{ marginTop: 8, fontSize: 12, color: "#b00" }}>{expImpErr}</div> : null}
      </div>
    );
  }

  const filteredSavedProfiles = React.useMemo(() => {
    const q = profileQuery.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    
return (savedProfiles ?? []).filter((p) => {
      const params = (p.params ?? null) as any;
      const tid = String(params?.templateId ?? p.templateId ?? "");
      if (profileTemplateFilter && tid !== profileTemplateFilter) return false;
      if (!tokens.length) return true;
      const hard = params?.hard ?? {};
      const soft = params?.soft ?? {};
      const hay = (
        `${p.name ?? ""} ${tid} ` +
        `outerSameColorMax=${String(hard?.outerSameColorMax ?? "")} ` +
        `centerMode=${String(hard?.centerMode ?? "")} ` +
        `maxConnectedPlanets=${String(hard?.maxConnectedPlanets ?? "")} ` +
        `h5IncludeScouts=${String(hard?.h5IncludeScouts ?? false)} ` +
        `wRimGap=${String(soft?.wRimGap ?? "")} wOuter=${String(soft?.wOuter ?? "")} wTouch=${String(soft?.wTouch ?? "")} ` +
        `wScout=${String(soft?.wScout ?? "")} wScoutCore=${String(soft?.wScoutCore ?? "")} ` +
        `wScoutByKey{twilight=${String(soft?.wScoutByScoutKey?.twilight ?? soft?.wScoutByScoutKey?.S1 ?? "")},` +
        `eclipse=${String(soft?.wScoutByScoutKey?.eclipse ?? soft?.wScoutByScoutKey?.S2 ?? "")},` +
        `rebellion=${String(soft?.wScoutByScoutKey?.rebellion ?? soft?.wScoutByScoutKey?.S3 ?? "")},` +
        `tfmars=${String(soft?.wScoutByScoutKey?.tfmars ?? soft?.wScoutByScoutKey?.S4 ?? "")}} ` +
        `wScoutCoreByKey{twilight=${String(soft?.wScoutCoreByScoutKey?.twilight ?? soft?.wScoutCoreByScoutKey?.S1 ?? "")},` +
        `eclipse=${String(soft?.wScoutCoreByScoutKey?.eclipse ?? soft?.wScoutCoreByScoutKey?.S2 ?? "")},` +
        `rebellion=${String(soft?.wScoutCoreByScoutKey?.rebellion ?? soft?.wScoutCoreByScoutKey?.S3 ?? "")},` +
        `tfmars=${String(soft?.wScoutCoreByScoutKey?.tfmars ?? soft?.wScoutCoreByScoutKey?.S4 ?? "")}} ` +
        `scoutCoreAttrib=${String(soft?.scoutCoreAttributionMode ?? "")} ` +
        `scoutRadius=${String(soft?.scoutRadius ?? "")} imbalanceMetric=${String(soft?.imbalanceMetric ?? "")} ` +
        `wFactionPref=${String(soft?.wFactionPref ?? soft?.wColorPref ?? "")} factionPref=${JSON.stringify(soft?.factionPref ?? soft?.colorPrefByType ?? {})} ` +
        `algoVersion=${String(params?.algoVersion ?? p.algoVersion ?? "")} evalVersion=${String(params?.evalVersion ?? p.evalVersion ?? "")} ` +
        `${p.searchKey}`
      ).toLowerCase();
      return tokens.every((tk) => hay.includes(tk));
    });
  }, [savedProfiles, profileQuery, profileTemplateFilter]);

  // breakdown table view config (render-only)
  // 列は種別ごと（eval_v7）: 評価 / 母星色 / 他色 / ガイア / 次元横断 / 原始・小惑星
  // 原始・小惑星（拡張星）は既定で出さない（評価の 2% 前後で盤面間の差も 1 点ほど。2026-10-10 ユーザー確定 2-(a)）。
  // 列の選択と「列を選ぶ」行の開閉は localStorage に覚える（復元は起動時 1 回、書込みは操作ハンドラのみ）
  const [breakdownCols, setBreakdownCols] = React.useState(() => ({
    total: true,
    own: true,
    other: true,
    gaia: true,
    transdim: true,
    extra: false,
    cntOuter: false,
    cntTouch: false,
  }));
  const [breakdownColsOpen, setBreakdownColsOpen] = React.useState(false);
  React.useEffect(() => {
    try {
      const raw = localStorage.getItem("gaia_board_breakdown_cols");
      if (raw) {
        const o = JSON.parse(raw);
        if (o && typeof o === "object") setBreakdownCols((prev) => ({ ...prev, ...Object.fromEntries(Object.entries(o).filter(([k, v]) => k in prev && typeof v === "boolean")) }));
      }
      if (localStorage.getItem("gaia_board_breakdown_cols_open") === "1") setBreakdownColsOpen(true);
    } catch {}
  }, []);
  const setBreakdownCol = React.useCallback((k: string, on: boolean) => {
    setBreakdownCols((prev) => {
      const next = { ...prev, [k]: on };
      try {
        localStorage.setItem("gaia_board_breakdown_cols", JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  // Ranking selection: show EXACT evaluated placement
  const [selectedPlacement, setSelectedPlacement] = React.useState<any[] | null>(null);
  const [selectedSeedLabel, setSelectedSeedLabel] = React.useState<string | null>(null);

  // Hard params
  const [outerSameColorMax, setOuterSameColorMax] = React.useState(DEFAULT_CONDITIONS.outerSameColorMax);
  const [centerMode, setCenterMode] = React.useState<"NONE" | "CENTER_7_9" | "CENTER_8" | "CENTER_7_8">(DEFAULT_CONDITIONS.centerMode);
  // H5: max connected planet cluster cap. 0 = disabled (default).
  const [maxConnectedPlanets, setMaxConnectedPlanets] = React.useState(DEFAULT_CONDITIONS.maxConnectedPlanets);
  // H5: include scout cells as planets for the connected-cluster check. false = disabled (default).
  const [h5IncludeScouts, setH5IncludeScouts] = React.useState(DEFAULT_CONDITIONS.h5IncludeScouts);
  
    React.useEffect(() => {
    const allowed = new Set(centerModeOptions.map((x) => x.value));
    if (!allowed.has(centerMode)) {
      setCenterMode("NONE");
    }
  }, [centerMode, centerModeOptions]);
  
  // Soft params
  // 端の罰点「欠けマス × w」（eval_v4）。wOuter / wTouch の2つの入力欄を置き換えた。
  const [wRimGap, setWRimGap] = React.useState(DEFAULT_CONDITIONS.wRimGap);
  // 既定値は「各軸が全体に占める割合」を実測して決めた（2026-07-30 ユーザー確定）。
  // 影響力の順を 船接触 > 船星系 > ガイア > 星系 > 最外周 > 外周 にしてある。
  // 実測(3p_lostFleet/24盤面): 31.2% / 27.0% / 23.4% / 13.9% / 3.3% / 1.2%
  const [wScout, setWScout] = React.useState(DEFAULT_CONDITIONS.wScout);
  const [wScoutCore, setWScoutCore] = React.useState(DEFAULT_CONDITIONS.wScoutCore);

  const [wScoutS1, setWScoutS1] = React.useState(DEFAULT_CONDITIONS.wScoutShips[0]);
  const [wScoutS2, setWScoutS2] = React.useState(DEFAULT_CONDITIONS.wScoutShips[1]);
  const [wScoutS3, setWScoutS3] = React.useState(DEFAULT_CONDITIONS.wScoutShips[2]);
  const [wScoutS4, setWScoutS4] = React.useState(DEFAULT_CONDITIONS.wScoutShips[3]);

  const [wScoutCoreS1, setWScoutCoreS1] = React.useState(DEFAULT_CONDITIONS.wScoutCoreShips[0]);
  const [wScoutCoreS2, setWScoutCoreS2] = React.useState(DEFAULT_CONDITIONS.wScoutCoreShips[1]);
  const [wScoutCoreS3, setWScoutCoreS3] = React.useState(DEFAULT_CONDITIONS.wScoutCoreShips[2]);
  const [wScoutCoreS4, setWScoutCoreS4] = React.useState(DEFAULT_CONDITIONS.wScoutCoreShips[3]);

  const [scoutCoreAttribBest, setScoutCoreAttribBest] = React.useState(DEFAULT_CONDITIONS.scoutCoreAttribBest);

  const [scoutRadius, setScoutRadius] = React.useState(DEFAULT_CONDITIONS.scoutRadius);
  const wImbalance = 100;
  // 指標(std/range)のドロップダウンは廃止し std 固定（ユーザー確定 2026-07-23。
  // キーには従来どおり imbalanceMetric:"std" が入り続けるので既存保存結果は不変。
  // range で保存済みの条件は適用しても std のまま=別バケットになる点は許容済み）。
  const imbalanceMetric = "std" as const;

  // eval_v6 までのガイア近接・星系の評価指数（wGaiaD1〜3 / wClusterSize）と LF のオプトイン
  // （applyExtraAxesLF、localStorage "gaia_lf_extra_axes"）は eval_v7 で廃止した。
  // 検索キーにも入らないので、保存済みの条件プロファイルの該当フィールドは読まない。

  // Color preference (by planetTypeTotals)
  const [wFactionPref, setWFactionPref] = React.useState(DEFAULT_CONDITIONS.wFactionPref);
  /**
   * 探索プロファイル（段階 1「条件の統一」2026-10-16）。色ごとの入力欄（prefBLACK … prefASTEROID、
   * 原始・小惑星は 2026-07-31 から）は廃止し、優遇はプロファイルの種族優遇（Map / Setup / List 共有）。
   * eval_v9（2026-10-17 ユーザー確定 3-(b)）からは色に導かず種族ごと、eval_v10（2026-10-27）からは Pair・Setup と同じ
   * 「上位 K に届かない分だけ減点」（evaluateSoft の種族優遇）。
   */
  const { active: activeSearchProfile } = useSearchProfiles();
  const sharedTopK = useSharedTopK();
  /** 検索キー／実行時に渡す種族優遇（種族 id → ±。0 はキーを持たない）。 */
  const factionPref = React.useMemo(
    () => sanitizeFactionPref(activeSearchProfile?.factionPref ?? {}),
    [activeSearchProfile]
  );

  const [trials, setTrials] = React.useState(30000);
  const [keepTop, setKeepTop] = React.useState(DEFAULT_CONDITIONS.keepTop);
  /** 結果バケツの容量（localStorage、既定 1000。v2.2.0） */
  const [mapCapacity, setMapCapacity] = React.useState(MAP_CAPACITY_DEFAULT);

  // trials is an execution setting (excluded from searchKeyParams / saved profiles),
  // so it needs its own persistence like seedMode. Read on mount to avoid hydration mismatch.
  React.useEffect(() => {
    try {
      const v = parseInt(localStorage.getItem("gaia_search_trials") ?? "", 10);
      if (Number.isFinite(v) && v > 0) setTrials(v);
    } catch {}
  }, []);

  // 書き込みは入力欄のハンドラだけ（見直し M8）
  const changeTrials = React.useCallback((n: number) => {
    setTrials(n);
    try {
      localStorage.setItem("gaia_search_trials", String(n));
    } catch {}
  }, []);

  const [busy, setBusy] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  // --- Continuous search (repeat until stopped) ---
  const [continuousMode, setContinuousMode] = React.useState(false);
  /** 連続検索の何回目か（進捗表示用。停止で 0 に） */
  const [continuousRun, setContinuousRun] = React.useState(0);
  /** 実行中の検索を即時に止める関数（searchRunner が渡す）。2026-10-10 ユーザー確定 案 (a) */
  const stopSearchRef = React.useRef<null | (() => void)>(null);
  /** 直近の検索が停止ボタンで中断されたときの件数（次の検索開始で消す） */
  const [stoppedAt, setStoppedAt] = React.useState<number | null>(null);
  /** 検索の経路（ワーカー / ワーカー（停止フラグなし）/ 本体スレッド）。進捗の行に出す診断用 */
  const [searchMode, setSearchMode] = React.useState<"worker" | "worker-nosab" | "main" | null>(null);
  /**
   * 検索中は画面を消さない（Screen Wake Lock。2026-10-11 ユーザー確定）。既定オン。localStorage に覚える
   * （復元は起動時 1 回、書込みは操作ハンドラのみ）。ページが前面にある間だけ効き、背景に回ると自動で解除される
   */
  const [keepAwake, setKeepAwake] = React.useState(true);
  const [wakeLockOn, setWakeLockOn] = React.useState(false);
  const wakeLockRef = React.useRef<any>(null);
  React.useEffect(() => {
    try {
      if (localStorage.getItem("gaia_board_keep_awake") === "0") setKeepAwake(false);
    } catch {}
    setMapCapacity(readMapCapacity());
  }, []);
  React.useEffect(() => {
    let cancelled = false;
    const release = () => {
      try {
        wakeLockRef.current?.release?.();
      } catch {}
      wakeLockRef.current = null;
      setWakeLockOn(false);
    };
    if (!busy || !keepAwake) {
      release();
      return;
    }
    const acquire = async () => {
      if (cancelled || wakeLockRef.current) return;
      if (typeof document === "undefined" || document.visibilityState !== "visible") return;
      const wl = (navigator as any)?.wakeLock;
      if (!wl?.request) return;
      try {
        const sentinel = await wl.request("screen");
        if (cancelled) {
          try {
            sentinel.release();
          } catch {}
          return;
        }
        wakeLockRef.current = sentinel;
        setWakeLockOn(true);
        // 背景に回ると自動で解除される。前面に戻ったときに取り直す
        sentinel.addEventListener?.("release", () => {
          if (wakeLockRef.current === sentinel) {
            wakeLockRef.current = null;
            setWakeLockOn(false);
          }
        });
      } catch {}
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") void acquire();
    };
    void acquire();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      release();
    };
  }, [busy, keepAwake]);
  const stopContinuousRef = React.useRef(false);
  // タブを移る（アンマウント）と検索も止める。止めないとワーカーが回り続けていた（見直し M11）。
  // 止めた時点の結果は通常の停止と同じく保存される
  React.useEffect(() => () => {
    stopContinuousRef.current = true;
    stopSearchRef.current?.();
  }, []);


  // --- Hash IO / shareable URL (?h=...) ---
  const [hashIo, setHashIo] = React.useState<string>("");
  const hashInputRef = React.useRef<HTMLInputElement | null>(null);
  const prevTokenRef = React.useRef<string>("");

  // Share URL (long, token-carrying link) is generated on demand only; normal
  // browsing keeps the address bar clean.
  const [shareUrl, setShareUrl] = React.useState<string>("");
  const [shareCopied, setShareCopied] = React.useState<boolean>(false);
  // If URL has ?h=..., apply it once results exist.
  const pendingHashRef = React.useRef<string | null>(null);
  const hashAppliedRef = React.useRef<boolean>(false);
  /**
   * URL の ?t=<templateId> で開かれたときのテンプレID。
   * 保存済み条件の自動適用（下の didAutoApplyRef の effect）はプロファイルの
   * テンプレへ which を戻すが、savedProfiles は非同期で届くのでマウント時の
   * ?t= より後に走り、後勝ちで上書きしてしまう（2026-07-30 報告）。
   * このrefが立っている間は自動適用にテンプレを触らせない。
   */
  const urlTemplateRef = React.useRef<string | null>(null);

  
const [activeResults, setActiveResults] = React.useState<RankedResult[]>([]);
  const [usedResults, setUsedResults] = React.useState<RankedResult[]>([]);
  const [resultsMode, setResultsMode] = React.useState<"active" | "used">("active");

  const applyHashToSelection = React.useCallback(
    (hashOrToken: string) => {
      const h = (hashOrToken ?? "").trim();
      if (!h) return;

      // 1) Prefer decoding placement directly from token (hash-only restore).
      const decoded = decodePlacementToken(h as any);
      if (decoded && Array.isArray(decoded)) {
        setPlacementOverride(decoded as any);
        setErrorMsg(null);
        return;
      }

      // 2) Fallback: select from existing results by placementHash (legacy 8-hex hash).
      //    This is kept for backward compatibility with old shared links.
      const all = [...activeResults, ...usedResults];
      const found = all.find((x: any) => String(x?.placementHash ?? "") === h);
      if (found) {
        // Clear override so normal selection drives the viewer
        setPlacementOverride(null);
setSelectedSeedLabel(String(found.seed ?? ""));
        return;
      }

      // If neither decode nor found, keep the input but show a lightweight message.
      setErrorMsg(`Hash/Token not found: ${h}`);
    },
    [activeResults, usedResults, setErrorMsg, setSelectedSeedLabel]
  );

  // Read hash from URL once (only present when arriving via a shared link).
  React.useEffect(() => {
    try {
      const url = new URL(window.location.href);
      const h = url.searchParams.get("h");
      if (h && h.trim()) {
        setHashIo(h.trim());
        pendingHashRef.current = h.trim();
        hashAppliedRef.current = false;

        // ?t=<templateId> があれば人数/拡張ラジオをそのマップに合わせる（#9-a）。
        // これが無いと現在の拡張ラジオのテンプレで placement を描画してしまい、
        // List の「Mapで開く」でマップが正しく出なかった。
        const t = url.searchParams.get("t");
        if (t && t.trim()) {
          urlTemplateRef.current = t.trim();
          applyTemplateFromId(t.trim());
          url.searchParams.delete("t");
        }

        // Drop ?h= from the address bar once captured: the board is restored
        // from pendingHashRef, and a shareable link is regenerated on demand
        // via the Share URL button, so normal browsing stays on a clean URL.
        url.searchParams.delete("h");
        window.history.replaceState(null, "", url.toString());
      }
    } catch {
      // ignore
    }
  }, []);

  // If URL hash/token is present, try to restore placement directly.
// If decoding fails (legacy 8-hex hash), fallback to selecting from existing results when available.
  React.useEffect(() => {
    if (hashAppliedRef.current) return;
    const h = pendingHashRef.current;
    if (!h) return;

    // Try decode immediately (works without any search results).
    const decoded = decodePlacementToken(h as any);
    if (decoded && Array.isArray(decoded)) {
      setPlacementOverride(decoded as any);
      hashAppliedRef.current = true;
      setErrorMsg(null);
      return;
    }

    // Legacy: wait until results exist then select by placementHash
    if (activeResults.length === 0 && usedResults.length === 0) return;
    applyHashToSelection(h);
    hashAppliedRef.current = true;
  }, [activeResults.length, usedResults.length, applyHashToSelection, setErrorMsg]);

  const [searchKey, setSearchKey] = React.useState<string | null>(null);
  const [searchKeyRaw, setSearchKeyRaw] = React.useState<string | null>(null);
  const [baseKeyRaw, setBaseKeyRaw] = React.useState<string | null>(null);
  const [oldVersionProfiles, setOldVersionProfiles] = React.useState<PersistedProfile[]>([]);
  const [activePersisted, setActivePersisted] = React.useState<PersistedCandidate[]>([]);
  const [usedPersisted, setUsedPersisted] = React.useState<PersistedCandidate[]>([]);

  const activePersistedRef = React.useRef<PersistedCandidate[]>([]);
  const usedPersistedRef = React.useRef<PersistedCandidate[]>([]);
  /** いま画面に出ている条件（searchKeyParams の stableStringify）。検索の保存時に「まだ同じ条件か」を見る（2026-12-10） */
  const currentParamsRawRef = React.useRef("");
  /** 連続検索が毎回いまの条件で回るよう、最新の handleGenerateRank を呼ぶ（2026-12-10） */
  const generateRankRef = React.useRef<() => Promise<void>>(async () => {});
  React.useEffect(() => {
    activePersistedRef.current = activePersisted;
  }, [activePersisted]);
  React.useEffect(() => {
    usedPersistedRef.current = usedPersisted;
  }, [usedPersisted]);
  const [progressCurrent, setProgressCurrent] = React.useState(0);
  const [progressBest, setProgressBest] = React.useState<number | null>(null);
  const [hardFailBy, setHardFailBy] = React.useState<Record<string, number>>({});


  const templateId = React.useMemo(() => {
    return String((template as any).templateId ?? (template as any).id ?? (which === "3p" ? "3p_lostFleet" : "4p_lostFleet"));
  }, [template, which]);
  templateIdRef.current = templateId;

  // Active (unused) persistence capacity per spec: max(TopK, 100).
  const capacityActive = React.useMemo(() => Math.max(keepTop, mapCapacity), [keepTop, mapCapacity]);

  const didAutoApplyRef = React.useRef(false);

  // テンプレIDから人数/拡張/which を合わせる（?h= 共有リンクの ?t= 用、#9-a）。
  // applySavedProfile と同じ対応表。base は 3/4 共用なので現人数を保持。
  const applyTemplateFromId = React.useCallback((tid: string) => {
    const id = String(tid ?? "");
    if (id === "base_34p" || id.startsWith("base")) {
      setWhich("base");
      setExpansion("base");
      writeSharedExpansion("base");
      // 縮小盤（base_3p_9 / base_3p_8）は 3 人専用。base_34p は 3・4 人共用
      const small = isBaseTemplateId(id) && id !== "base_34p";
      setPlayers((prev) => {
        const p = small ? 3 : prev === 3 || prev === 4 ? prev : 4;
        writeSharedPlayers(p);
        return p;
      });
      const size = mapSizeOfTemplateId(id);
      setMapSize(size);
      writeSharedMapSize(size);
      setOuterSameColorMax(2);
    } else if (id.startsWith("3p")) {
      setWhich("3p");
      setPlayers(3);
      setExpansion("lostFleet");
      writeSharedPlayers(3);
      writeSharedExpansion("lostFleet");
      setOuterSameColorMax(1);
    } else if (id.startsWith("4p")) {
      setWhich("4p");
      setPlayers(4);
      setExpansion("lostFleet");
      writeSharedPlayers(4);
      writeSharedExpansion("lostFleet");
      setOuterSameColorMax(1);
    }
  }, []);

  const applySavedProfile = React.useCallback(
    (p: PersistedProfile, opts?: { closePanel?: boolean; keepTemplate?: boolean; importPref?: boolean }) => {
      const closePanel = opts?.closePanel !== false; // default true
      const keepTemplate = opts?.keepTemplate === true; // default false
      const params = (p.params ?? null) as any;
      const tid = String(params?.templateId ?? p.templateId ?? "");
      const hasParams = !!params;

      if (!hasParams) return;

      // keepTemplate: URL の ?t= で開かれたときは、そちらを優先してテンプレ
      // （which / 人数 / 拡張）を触らない。条件そのものは通常どおり復元する。
      const tmpl = keepTemplate ? "" : tid;

      // Keep the shared players/expansion selection in sync with the profile's
      // template (Lost Fleet 3p/4p, or base_34p which is shared by 3/4 players).
      if (isBaseTemplateId(tmpl)) {
        setWhich("base");
        setExpansion("base");
        writeSharedExpansion("base");
        // base_34p は3・4人共用: 現在の人数が3/4ならそのまま、それ以外は4に補正。縮小盤は 3 人専用
        const small = tmpl !== "base_34p";
        setPlayers((prev) => {
          const p = small ? 3 : prev === 3 || prev === 4 ? prev : 4;
          writeSharedPlayers(p);
          return p;
        });
        const size = mapSizeOfTemplateId(tmpl);
        setMapSize(size);
        writeSharedMapSize(size);
      } else if (tmpl.startsWith("3p")) {
        setWhich("3p");
        setPlayers(3);
        setExpansion("lostFleet");
        writeSharedPlayers(3);
        writeSharedExpansion("lostFleet");
      } else if (tmpl.startsWith("4p")) {
        setWhich("4p");
        setPlayers(4);
        setExpansion("lostFleet");
        writeSharedPlayers(4);
        writeSharedExpansion("lostFleet");
      }

      // placementMethod はテンプレ切替とは独立の検索条件なので、?t= 優先時も復元する。
      if (isBaseTemplateId(tid)) {
        const pm = Number((params as any)?.placementMethod);
        if (pm === 1 || pm === 2 || pm === 3) setPlacementMethod(pm as 1 | 2 | 3);
      }

      try {
        if (params?.hard?.outerSameColorMax != null) setOuterSameColorMax(Number(params.hard.outerSameColorMax));
        if (params?.hard?.centerMode != null) setCenterMode(String(params.hard.centerMode) as any);
        // H5: field absent (older saved profiles) => restore as 0 (disabled).
        setMaxConnectedPlanets(
          params?.hard?.maxConnectedPlanets != null ? Number(params.hard.maxConnectedPlanets) : 0
        );
        // H5: field absent (older saved profiles) => restore as false (disabled).
        setH5IncludeScouts(!!params?.hard?.h5IncludeScouts);
        // 欠けマス罰点: 0 のときはキーからフィールドを省くので、無ければ 0（無効）として復元する。
        // eval_v3 までのプロファイル（wOuter / wTouch）も 0 になる（旧バージョンの印が付く）。
        setWRimGap(params?.soft?.wRimGap != null ? Number(params.soft.wRimGap) : 0);
        if (params?.soft?.wScout != null) setWScout(Number(params.soft.wScout));
        if (params?.soft?.wScoutCore != null) setWScoutCore(Number(params.soft.wScoutCore));
        if (params?.soft?.scoutRadius != null) setScoutRadius(Number(params.soft.scoutRadius));
try {
  const sw = (params as any)?.soft?.wScoutByScoutKey;
  if (sw) {
    if ((sw as any).twilight != null) setWScoutS1(Number((sw as any).twilight));
    else if (sw.S1 != null) setWScoutS1(Number(sw.S1));
    if ((sw as any).eclipse != null) setWScoutS2(Number((sw as any).eclipse));
    else if (sw.S2 != null) setWScoutS2(Number(sw.S2));
    if ((sw as any).rebellion != null) setWScoutS3(Number((sw as any).rebellion));
    else if (sw.S3 != null) setWScoutS3(Number(sw.S3));
    if ((sw as any).tfmars != null) setWScoutS4(Number((sw as any).tfmars));
    else if (sw.S4 != null) setWScoutS4(Number(sw.S4));
  }
  const scw = (params as any)?.soft?.wScoutCoreByScoutKey;
  if (scw) {
    if ((scw as any).twilight != null) setWScoutCoreS1(Number((scw as any).twilight));
    else if (scw.S1 != null) setWScoutCoreS1(Number(scw.S1));
    if ((scw as any).eclipse != null) setWScoutCoreS2(Number((scw as any).eclipse));
    else if (scw.S2 != null) setWScoutCoreS2(Number(scw.S2));
    if ((scw as any).rebellion != null) setWScoutCoreS3(Number((scw as any).rebellion));
    else if (scw.S3 != null) setWScoutCoreS3(Number(scw.S3));
    if ((scw as any).tfmars != null) setWScoutCoreS4(Number((scw as any).tfmars));
    else if (scw.S4 != null) setWScoutCoreS4(Number(scw.S4));
  }
  const mode = String((params as any)?.soft?.scoutCoreAttributionMode ?? "all");
  setScoutCoreAttribBest(mode === "best");
} catch {}

        // imbalanceMetric は std 固定（ドロップダウン廃止に伴い復元もしない）
        // ガイア近接・星系（wGaiaDist1〜3 / wClusterSize）は eval_v7 で廃止。旧プロファイルにあっても読まない
        {
          const w = (params as any)?.soft?.wFactionPref ?? (params as any)?.soft?.wColorPref;
          if (w != null) setWFactionPref(Number(w) || 0);
        }
        // 色優遇は探索プロファイルの種族優遇から導くようになった（2026-10-16）。保存済み条件に色の値が
        // あれば、ユーザー操作の適用（importPref）のときだけ同じ色の 2 種族へ取り込む。起動時の自動適用
        // （effect）では書き込まない（localStorage の規律）。取り込まないと検索キーが一致しないことがある
        // （旧条件の色の値と、いまの種族優遇から導く色の値が違えば別バケツ）。
        try {
          if (opts?.importPref) {
            const soft = (params as any)?.soft ?? {};
            // eval_v9 からの条件は種族ごと（soft.factionPref）。eval_v8 までの色の値は同じ色の 2 種族へ取り込む
            const fp = soft.factionPref ? sanitizeFactionPref(soft.factionPref) : factionPrefFromColorPref(soft.colorPrefByType ?? soft.colorBiasByType ?? null);
            const activeId = readActiveProfileId();
            const activeProfile = readSearchProfiles().find((x) => x.id === activeId) ?? null;
            if (activeProfile) updateSearchProfile(activeProfile.id, { factionPref: fp });
            else if (Object.keys(fp).length > 0) createSearchProfile(DEFAULT_PROFILE_NAME[lang], { factionPref: fp });
          }
        } catch {}
      } catch {}

      if (typeof p.lastTopK === "number" && Number.isFinite(p.lastTopK) && p.lastTopK > 0) {
        setKeepTop(Math.floor(p.lastTopK));
      }

      try {
        localStorage.setItem(LAST_APPLIED_SEARCHKEY, String(p.searchKey));
      } catch {}

      if (closePanel) setShowSavedConditions(false);
    },
    [setWhich, setOuterSameColorMax, setCenterMode, setMaxConnectedPlanets, setH5IncludeScouts, setWRimGap, setWScout, setWScoutCore, setScoutRadius, setWFactionPref, setKeepTop, setShowSavedConditions, lang]
  );

  // ---------- 探索プロファイルとの接続（段階 1「条件の統一」2026-10-16） ----------
  /** いまの画面の条件（検索キーが決まるまで null）。帯の「一致 / 差分あり」の比較と「登録」に使う */
  const currentSearchProfileMap = React.useMemo<SearchProfileMap | null>(
    () => (searchKey && searchKeyRaw ? { searchKey, paramsRaw: searchKeyRaw, templateId } : null),
    [searchKey, searchKeyRaw, templateId]
  );
  /** 帯の「登録した条件を適用」。保存済み条件の適用と同じ経路（paramsRaw を params に戻す） */
  const applySearchProfileMap = React.useCallback(
    (m: SearchProfileMap) => {
      let params: any = null;
      try {
        params = m.paramsRaw ? JSON.parse(m.paramsRaw) : null;
      } catch {
        params = null;
      }
      if (!params) return;
      const now = Date.now();
      applySavedProfile(
        { searchKey: m.searchKey, templateId: m.templateId, paramsRaw: m.paramsRaw, params, activeCount: 0, usedCount: 0, createdAt: now, updatedAt: now },
        { closePanel: false }
      );
    },
    [applySavedProfile]
  );
  const describeSearchProfileMap = React.useCallback(
    (m: SearchProfileMap) => {
      const tid = m.templateId;
      return `${templateLabel(tid, lang)} · ${m.searchKey.slice(0, 8)}`;
    },
    [lang]
  );
  const describeSearchProfileSetup = React.useCallback(
    (s: { params: unknown }) => {
      const su = ((s.params as any)?.setup ?? {}) as { mode?: string; playerCount?: number };
      const mode = su.mode === "lostFleet" ? "LF" : lang === "ja" ? "基本版" : "Base";
      return `${mode} ${su.playerCount ?? 4}p`;
    },
    [lang]
  );

  /**
   * 検索条件を既定値へ戻して「新規」から始める（2026-07-30 要望）。
   *
   * 保存済み条件は起動時に自動適用されるので、既定値を変えても保存済みの値に
   * 上書きされて新しい既定値が出てこない。ここで状態を既定へ戻し、あわせて
   * 自動適用のポインタ（LAST_APPLIED_SEARCHKEY）も消して、次回起動でも
   * 既定値から始まるようにする。
   * 人数・拡張（テンプレート）は検索条件ではないので触らない。
   * 保存済みのマップやプロファイルは消さない（条件を戻すだけ）。
   */
  const resetConditionsToDefaults = React.useCallback(() => {
    const D = DEFAULT_CONDITIONS;
    setOuterSameColorMax(D.outerSameColorMax);
    setCenterMode(D.centerMode);
    setMaxConnectedPlanets(D.maxConnectedPlanets);
    setH5IncludeScouts(D.h5IncludeScouts);

    setWRimGap(D.wRimGap);
    setWScout(D.wScout);
    setWScoutCore(D.wScoutCore);
    setWScoutS1(D.wScoutShips[0]);
    setWScoutS2(D.wScoutShips[1]);
    setWScoutS3(D.wScoutShips[2]);
    setWScoutS4(D.wScoutShips[3]);
    setWScoutCoreS1(D.wScoutCoreShips[0]);
    setWScoutCoreS2(D.wScoutCoreShips[1]);
    setWScoutCoreS3(D.wScoutCoreShips[2]);
    setWScoutCoreS4(D.wScoutCoreShips[3]);
    setScoutCoreAttribBest(D.scoutCoreAttribBest);
    setScoutRadius(D.scoutRadius);

    setWFactionPref(D.wFactionPref);
    // 種族優遇（探索プロファイル側の設定。Map / Setup / List 共有）も「優遇なし」へ戻す（2026-10-17 ユーザー確定 4）。
    if (activeSearchProfile) updateSearchProfile(activeSearchProfile.id, { factionPref: {} });

    setKeepTop(D.keepTop);

    try {
      localStorage.removeItem(LAST_APPLIED_SEARCHKEY);
    } catch {
      // ignore
    }
  }, [activeSearchProfile, ]);


  const refreshProfiles = React.useCallback(async () => {
    try {
      const rows = await loadProfilesFromDb(200);
      setSavedProfiles(rows);
    } catch (e) {
      console.error(e);
      setSavedProfiles([]);
    }
  }, []);

  // Condition-identity objects (searchKey / baseKey).
  // base_34p: scout系・centerMode はフィールドごと省略（スプレッド構築の既存ルール踏襲、
  // LFキーはバイト不変）。placementMethod は base のみトップレベルに含める。
  const keyHard = React.useMemo(() => {
    return isBase
      ? {
          minSameColorDist: 3,
          outerSameColorMax,
          ...(maxConnectedPlanets > 0 ? { maxConnectedPlanets } : {}),
        }
      : {
          minSameColorDist: 3,
          outerSameColorMax,
          centerMode,
          ...(maxConnectedPlanets > 0 ? { maxConnectedPlanets } : {}),
          ...(maxConnectedPlanets > 0 && h5IncludeScouts ? { h5IncludeScouts: true } : {}),
        };
  }, [isBase, outerSameColorMax, centerMode, maxConnectedPlanets, h5IncludeScouts]);

  // 種族優遇の上位 K（eval_v10）。共有設定（帯の「上位 K」）、未設定なら人数＋2（LF はテンプレートの人数、基本版は共有の人数）
  const prefPlayers = templateId.startsWith("3p") ? 3 : templateId.startsWith("4p") ? 4 : players;
  const prefTopK = topKOf(prefPlayers, sharedTopK);
  // 種族優遇の検索キー（eval_v10 から、優遇が無いときはフィールドごと省く ＝ 係数や K を変えてもバケツが割れない）
  const prefSoft = React.useMemo(
    () => (Object.keys(factionPref).length > 0 ? { wFactionPref, factionPref, factionPrefTopK: prefTopK } : {}),
    [wFactionPref, factionPref, prefTopK]
  );

  const keySoft = React.useMemo(() => {
    // ガイア近接・星系（wGaiaDist1〜3 / wClusterSize）は eval_v7 で廃止（新バケツなので互換の問題なし）。
    // 欠けマス罰点（eval_v4）: 0 のときはフィールドごと省く（互換の鉄則）。
    const rimGap = wRimGap > 0 ? { wRimGap } : {};
    return isBase
      ? {
          ...rimGap,
          wImbalance,
          imbalanceMetric,
          ...prefSoft,
        }
      : {
          ...rimGap,
          wScout,
          wScoutCore,
          scoutRadius,
          wImbalance,
          imbalanceMetric,
          wScoutByScoutKey: { twilight: wScoutS1, eclipse: wScoutS2, rebellion: wScoutS3, tfmars: wScoutS4 },
          wScoutCoreByScoutKey: { twilight: wScoutCoreS1, eclipse: wScoutCoreS2, rebellion: wScoutCoreS3, tfmars: wScoutCoreS4 },
          scoutCoreAttributionMode: scoutCoreAttribBest ? "best" : "all",
          ...prefSoft,
        };
  }, [isBase, wRimGap, wScout, wScoutCore, wScoutS1, wScoutS2, wScoutS3, wScoutS4, wScoutCoreS1, wScoutCoreS2, wScoutCoreS3, wScoutCoreS4, scoutCoreAttribBest, scoutRadius, wImbalance, imbalanceMetric, prefSoft]);

  const searchKeyParams = React.useMemo(() => {
    return {
      templateId,
      ...(isBase ? { placementMethod } : {}),
      algoVersion: SEARCH_ALGO_VERSION,
      evalVersion: EVAL_VERSION,
      // H5: only include maxConnectedPlanets when > 0, so the default (0=disabled)
      // produces a byte-identical stableStringify to the pre-H5 hard object
      // (keeps existing saved-result search keys stable).
      hard: keyHard,
      soft: keySoft,

      // Note: trials/TopK/seedStart are execution settings, not part of the condition key.
    };
  }, [templateId, isBase, placementMethod, keyHard, keySoft]);
  currentParamsRawRef.current = stableStringify(searchKeyParams);
  generateRankRef.current = handleGenerateRank;
  const baseKeyParams = React.useMemo(() => {
    // Same condition identity excluding version fields. TopK is intentionally excluded per spec.
    return {
      templateId,
      ...(isBase ? { placementMethod } : {}),
      hard: keyHard,
      soft: keySoft,
    };
  }, [templateId, isBase, placementMethod, keyHard, keySoft]);



  React.useEffect(() => {
    refreshProfiles();
  }, [refreshProfiles]);

  // Auto-apply saved condition on first load (if any exist).
  React.useEffect(() => {
    if (didAutoApplyRef.current) return;
    if (!savedProfiles || savedProfiles.length === 0) return;

    const pickLatest = (arr: PersistedProfile[]) =>
      (arr ?? [])
        .slice()
        .sort((a, b) => Number(b.updatedAt ?? 0) - Number(a.updatedAt ?? 0))[0] ?? null;

    // いまのテンプレート（共有の人数・拡張・盤面、または ?t=）の条件だけを候補にする。別テンプレートの条件を当てると
    // 共有の人数・拡張・盤面まで書き換わり、4 人を選んで Map を開くと前回の 3 人に戻っていた（見直し M6、2026-12-10 ユーザー確定
    // 「合う条件だけ適用」）。合う条件が無ければ自動適用しない（既定の条件のまま）
    const tidOf = (p: PersistedProfile) => String((p.params as { templateId?: unknown } | null)?.templateId ?? p.templateId ?? "");
    const withParams = (savedProfiles ?? []).filter((p) => !!p.params && tidOf(p) === templateId);

    let chosen: PersistedProfile | null = null;

    // 1) last applied
    try {
      const last = localStorage.getItem(LAST_APPLIED_SEARCHKEY);
      if (last) {
        chosen = withParams.find((p) => p.searchKey === last) ?? null;
      }
    } catch {}

    // 2) latest named among those with params
    if (!chosen) {
      const named = withParams.filter((p) => String(p.name ?? "").trim().length > 0);
      chosen = pickLatest(named);
    }

    // 3) latest remaining among those with params
    if (!chosen) {
      chosen = pickLatest(withParams);
    }

    didAutoApplyRef.current = true;
    if (!chosen) return;
    // ?t= で開かれたときはテンプレを触らせない（?t= が後勝ちで潰されるのを防ぐ）。
    applySavedProfile(chosen, { closePanel: false, keepTemplate: !!urlTemplateRef.current });
  }, [savedProfiles, applySavedProfile, templateId]);


  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const raw = stableStringify(searchKeyParams);
        const key = await sha256Hex(raw);
        const baseRaw = stableStringify(baseKeyParams);
        if (cancelled) return;
        setSearchKeyRaw(raw);
        setSearchKey(key);
        setBaseKeyRaw(baseRaw);
        try {
          const sameBase = await loadProfilesByBaseKeyRaw(baseRaw);
          // eval_v9 までのキーは優遇が無くても wFactionPref と空の factionPref を持っていた（既定 25）。優遇の無い条件では
          // その形の旧プロファイルも「コピー」の対象に出す（eval_v10 で省くようにしたため、そのままでは一致しない）
          if (!("factionPref" in baseKeyParams.soft)) {
            const legacyRaw = stableStringify({ ...baseKeyParams, soft: { ...baseKeyParams.soft, wFactionPref: 25, factionPref: {} } });
            if (legacyRaw !== baseRaw) sameBase.push(...(await loadProfilesByBaseKeyRaw(legacyRaw)));
          }
          const db = await openDb();
          const currentProfile = await idbGetByKey<PersistedProfile>(db, STORE_PROFILES, key);
          const copiedSet = new Set((currentProfile?.copiedFromKeys ?? []).map((k) => String(k)));
          const olds = (sameBase ?? []).filter(
            (p) =>
              String(p.searchKey) !== String(key) &&
              (p.algoVersion !== SEARCH_ALGO_VERSION || p.evalVersion !== EVAL_VERSION) &&
              !copiedSet.has(String(p.searchKey))
          );
          if (!cancelled) setOldVersionProfiles(olds);
        } catch (e) {
          console.error(e);
          if (!cancelled) setOldVersionProfiles([]);
        }
      } catch (e) {
        console.error(e);
        if (cancelled) return;
        setSearchKeyRaw(null);
        setSearchKey(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [searchKeyParams, baseKeyParams]);

  React.useEffect(() => {
    if (!searchKey) return;
    let cancelled = false;
    (async () => {
      try {
        // Reset view to active for a new condition key.
        setResultsMode("active");
        setSelectedPlacement(null);
        setSelectedSeedLabel(null);

        const loaded = await loadFromDb(searchKey, capacityActive);
        if (cancelled) return;

        setActivePersisted(loaded.active);
        setUsedPersisted(loaded.used);

        setActiveResults(loaded.active.map(toRankedResult));
        setUsedResults(loaded.used.map(toRankedResult));
        // 結果が 0 件の条件はプロファイルを作らない（条件を触るだけで空のプロファイルが増え、件数上限で結果のある条件が
        // 押し出され得た。見直し M7。Pair の条件プロファイルと同じ扱い）。検索で結果が入ると persistResults が登録する
        if (loaded.active.length + loaded.used.length === 0) return;
await upsertProfileToDb(searchKey, {
  algoVersion: SEARCH_ALGO_VERSION,
  evalVersion: EVAL_VERSION,
  templateId,
  paramsRaw: searchKeyRaw,
  params: searchKeyParams as any,
  activeCount: loaded.active.length,
  usedCount: loaded.used.length,
  lastTopK: keepTop,
  updatedAt: Date.now(),
});
refreshProfiles();
      } catch (e) {
        console.error(e);
        if (cancelled) return;
        setActivePersisted([]);
        setUsedPersisted([]);
        setActiveResults([]);
        setUsedResults([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [searchKey, capacityActive, templateId, searchKeyRaw, keepTop, searchKeyParams, refreshProfiles]);

  // build sector lookup (MapBoardViewer / previewBoard use)
  const allSectors = React.useMemo<any[]>(() => getAllSectors(), []);

  const sectorById = React.useMemo(() => buildSectorLookup(allSectors as any), [allSectors]);
  const sectorImgById = React.useMemo(() => buildSectorImgById(), []);

  /**
   * placementBase: SSOT（表示用は必ずこれ）
   * - Ranking selection => selectedPlacement (evaluated placement)
   * - Otherwise (manual seed preview) => makeSearchPlacementFromSeed(templateId, seed)
   */
  const placementBaseResult = React.useMemo(() => {
    try {
      if (selectedPlacement && Array.isArray(selectedPlacement) && selectedPlacement.length > 0) {
        return { ok: true as const, placement: selectedPlacement as any[] };
      }
      // 検索と同じ「数値の種」で作る（2026-12-10）。文字列のまま渡すと hashSeed を通って別の盤面になり、
      // 選択が外れたときに盤面とシードの内訳表・共有 URL が食い違っていた。固定シードの検索の 1 件目とも一致する。
      const made = makeSearchPlacementFromSeed({
        templateId,
        seed: parseSeedStart(seed),
        ...(isBase ? { placementMethod } : {}),
      });
      return { ok: true as const, placement: made.placement as any[] };
    } catch (e: any) {
      return { ok: false as const, message: e?.message ? String(e.message) : String(e) };
    }
  }, [selectedPlacement, templateId, seed, isBase, placementMethod]);

  React.useEffect(() => {
    if (!placementBaseResult.ok) setErrorMsg(placementBaseResult.message);
    else setErrorMsg(null);
  }, [placementBaseResult]);

  const placementBase = React.useMemo(() => (placementOverride ?? (placementBaseResult.ok ? placementBaseResult.placement : [])), [placementBaseResult, placementOverride]);

  const currentHash = React.useMemo(() => {
    try {
      return computePlacementHash(placementBase as any);
    } catch {
      return "-";
    }
  }, [placementBase]);

  const currentToken = React.useMemo(() => {
    try {
      return encodePlacementToken(placementBase as any);
    } catch {
      return currentHash;
    }
  }, [placementBase, currentHash]);

  // Build the long, shareable link on demand (attaches the placement token as
  // ?h=), copy it to the clipboard, and reveal it so it can also be copied
  // manually. Normal browsing never writes this token to the URL.
  const handleShareUrl = React.useCallback(() => {
    try {
      const token = String(currentToken ?? "").trim();
      const url = new URL(window.location.href);
      if (token) url.searchParams.set("h", token);
      else url.searchParams.delete("h");
      const s = url.toString();
      setShareUrl(s);
      setShareCopied(true);
      copyText(s);
      window.setTimeout(() => setShareCopied(false), 2000);
    } catch {
      // ignore
    }
  }, [currentToken]);

  // Keep Hash input in sync with the currently displayed placement token,
  // unless the user is actively editing the field.
  React.useEffect(() => {
    const token = String(currentToken ?? "").trim();
    if (!token) return;

    const prev = prevTokenRef.current;
    const isEditing = document.activeElement === hashInputRef.current;

    // If the user hasn't typed anything yet, or the field was previously showing the prior token,
    // sync it to the new token.
    if (!isEditing && (hashIo.trim() === "" || hashIo.trim() === prev)) {
      setHashIo(token);
    }

    prevTokenRef.current = token;
  }, [currentToken, hashIo]);

  const placementForViewer = React.useMemo(
    () => placementBase.map((p) => ({ ...p })) as any as ViewerPlacementItem[],
    [placementBase]
  );

  // UI: offsets (確定済み) — @/gaia/board/viewerAssets へ抽出済み
  const imgOffsetBySlotId = IMG_OFFSET_BY_SLOT;
  const rotOffsetsBySlotId = ROT_OFFSETS_BY_SLOT;

  
const allResults = React.useMemo(() => {
  return [...activeResults, ...usedResults];
}, [activeResults, usedResults]);

// current result (Logical SSOT) for shown seed
const matchedResult = React.useMemo(() => {
  const target = String(selectedSeedLabel ?? seed ?? "");
  if (!target) return null;
  return allResults.find((r) => String((r as any).seed) === target) ?? null;
}, [allResults, seed, selectedSeedLabel]);

// When a board is shown without a matching evaluated result — notably a shared
// ?h= link, which restores only the placement (the image) and has no Top-K
// entry — evaluate the placement on the fly so the summary and the color
// breakdown table populate too. Uses the viewer's current hard/soft params
// (weighted axes therefore reflect the viewer's settings, not the sender's).
const derivedResult = React.useMemo(() => {
  if (matchedResult) return null; // an authoritative evaluated result exists
  // Only for a board restored from a token/hash (shared ?h= link). Normal
  // browsing keeps its "no current result until you select one" behavior.
  if (!placementOverride) return null;
  if (!Array.isArray(placementBase) || placementBase.length === 0) return null;
  try {
    const lm = buildLogicalMapFromPlacement({ templateId, placement: placementBase as any });
    const extracted = extractForEval(lm as any, searchKeyParams.hard as any);
    const evaluation = evaluateSoft(extracted, searchKeyParams.soft as any);
    return {
      seed: String(selectedSeedLabel ?? seed ?? ""),
      score: evaluation.score,
      placement: placementBase,
      placementHash: currentHash,
      evaluation: { breakdown: evaluation.breakdown },
    } as any;
  } catch {
    return null;
  }
}, [matchedResult, placementOverride, placementBase, templateId, searchKeyParams, currentHash, selectedSeedLabel, seed]);

const currentResult = matchedResult ?? derivedResult;


// 表示用の「直近に表示した結果」を保持する。検索条件（soft重みなど）を変えると
// searchKey が変わり結果バケットが空に載せ替わって currentResult が null になり、
// 「表示Map詳細」の色別内訳テーブルが消えてパネルが縮む（＝下の評価指数がズレる）。
// これを防ぐため、null のときは直近結果を表示にフォールバックする（次の検索や
// テンプレ切替で更新／クリア）。ユーザー要望 2026-07-24。
const lastShownResultRef = React.useRef<RankedResult | null>(null);
React.useEffect(() => {
  if (currentResult) lastShownResultRef.current = currentResult as RankedResult;
}, [currentResult]);
const displayResult = currentResult ?? lastShownResultRef.current;

/**
 * 表示用の breakdown。保存済みの検索結果は「検索したときの監査データ」を
 * そのまま持っているので、あとから増えたマーカー用の座標付きヒット（船別）を
 * 持っていない。数値は保存されているので表には出るのにマーカーだけ出ない、
 * という状態になる（2026-07-30 報告）。
 * 足りないときだけ、表示中の盤面から評価をやり直して監査データを作り直す。
 * スコアやランキングには触れない（表示用の breakdown だけを差し替える）。
 */
const displayBreakdown = React.useMemo(() => {
  const b: any = getBreakdown(displayResult);
  // v2.2.0 からの保存は内訳を持たない（配置とスコアだけ）。表示中の盤面があれば配置から評価し直す
  if (!b && !displayResult) return null;
  const a = b?.audit ?? {};
  const needsShipId =
    (a.scout?.scoutHits?.length ?? 0) > 0 && a.scout.scoutHits[0]?.scoutId === undefined;
  const needsCoreShip =
    (a.scoutCore?.coreHits?.length ?? 0) > 0 && a.scoutCore.coreHits[0]?.scoutId === undefined;
  // eval_v6 までの保存結果は種別ごとの列（byFaction[*].byKind、2026-10-07 eval_v7）を持たない
  // （eval_v4 までは種族ごとの集計も無い）ので、表示だけ現バージョンの評価で作り直す（スコア・順位はそのまま）。
  const bf = a.startAccess?.byFaction;
  const needsStart = !bf || !Object.values(bf).some((e: any) => e && typeof e.byKind === "object");
  if (!needsShipId && !needsCoreShip && !needsStart) return b;
  const placement = (displayResult as any)?.placement ?? placementBase;
  if (!Array.isArray(placement) || placement.length === 0) return b;
  try {
    const lm = buildLogicalMapFromPlacement({ templateId, placement: placement as any });
    const extracted = extractForEval(lm as any, searchKeyParams.hard as any);
    return evaluateSoft(extracted, searchKeyParams.soft as any).breakdown;
  } catch {
    return b;
  }
}, [displayResult, placementBase, templateId, searchKeyParams]);

// #9 マーカー連動: 詳細表クリックで選んだ (軸,色) ソースごとにマーカー配列を保持。
// 単一選択（再クリック解除）＋Ctrlで複数トグル。表示中の盤面が変わったらクリア。
const [markSources, setMarkSources] = React.useState<Map<string, BreakdownMarker[]>>(new Map());
const onMark = React.useCallback(
  (sourceId: string, markers: BreakdownMarker[], additive: boolean) => {
    setMarkSources((prev) => {
      if (additive) {
        const next = new Map(prev);
        if (next.has(sourceId)) next.delete(sourceId);
        else next.set(sourceId, markers);
        return next;
      }
      // 通常クリック: 単独選択中の同ソース再クリックは解除、それ以外は置換。
      if (prev.has(sourceId) && prev.size === 1) return new Map();
      const single = new Map<string, BreakdownMarker[]>();
      single.set(sourceId, markers);
      return single;
    });
  },
  []
);
const activeSources = React.useMemo(() => new Set(markSources.keys()), [markSources]);

/**
 * 評価指数のセル（ラベル＋入力欄のかたまり）をクリック可能にする（2026-07-30 要望）。
 * 詳細表の列ヘッダ ◎ と同じ sourceId を使うので、どちらから押しても同じ枠が光る。
 * 数値を編集したいときに邪魔をしないよう、input 上のクリックは無視する。
 */
const evalCellMark = React.useCallback(
  (
    sourceId: string,
    axis: MarkAxis,
    opts?: { scoutId?: string },
    extraTip?: string
  ): React.HTMLAttributes<HTMLLabelElement> => ({
    onClick: (e) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.closest("input"))) return;
      const audit = (displayBreakdown as any)?.audit ?? null;
      if (!audit) return;
      onMark(sourceId, axisMarkers(audit, axis, null, lang, opts), e.ctrlKey || e.metaKey);
    },
    title:
      (extraTip ? `${extraTip}\n` : "") +
      (lang === "ja"
        ? "クリックでこの指数が効いている惑星を地図にマーク（Ctrlで複数選択）"
        : "Click to mark the planets this weight applies to (Ctrl = multi-select)"),
    style: {
      cursor: "pointer",
      boxShadow: activeSources.has(sourceId) ? "inset 0 0 0 2px #2b7fe0" : undefined,
    },
  }),
  [displayResult, lang, onMark, activeSources]
);

/** EVAL_CELL のスタイルと合成して label へ渡すためのヘルパ。 */
const evalCellProps = React.useCallback(
  (
    sourceId: string,
    axis: MarkAxis,
    opts?: { scoutId?: string },
    extraTip?: string
  ) => {
    const p = evalCellMark(sourceId, axis, opts, extraTip);
    return { ...p, style: { ...EVAL_CELL, ...(p.style ?? {}) } };
  },
  [evalCellMark]
);
/**
 * 評価/audit のセル座標（論理マップのフレーム）→ 描画のセル座標（テンプレートの
 * フレーム）の対応表。
 *
 * この2つは別フレームで、スロットごとに向きが反転している（テンプレの slot.pos と
 * SLOT_CENTERS_* が独立に採寸されているため。実測: base_34p は全スロットで
 * slot.pos + logicalCenter = (19,14) の一定値だが、LFテンプレでは 17/18/19 と
 * スロットごとにばらつくので単一の回転では表せない）。
 * そのため audit のキーをそのまま描画座標に使うとマーカーが大きくズレる
 * （2026-07-30 報告）。スロットごとに中心セル（localKey "0,0"）を基準にして
 *   templateCell = templateSlotPos - (logicalCell - logicalCenter)
 * で変換する。全テンプレ・全セルで中心セルが存在し、変換後は必ず自スロット中心の
 * 半径2以内に収まることを確認済み。
 */
const cellKeyToTile = React.useMemo(() => {
  const m = new Map<string, { slotId: string; localKey: string }>();
  try {
    const lm: any = buildLogicalMapFromPlacement({
      templateId,
      placement: placementForViewer as any,
    });
    for (const c of lm.cellsByKey.values()) {
      m.set(`${c.pos.q},${c.pos.r}`, { slotId: c.slotId, localKey: c.localKey });
    }
  } catch {
    // 取れないときは素通し（viewer 側がタイル単位のマーカーにフォールバックする）
  }
  return m;
}, [templateId, placementForViewer]);

/**
 * 表示中の placement が、いま選ばれているテンプレのものかを突き合わせる。
 *
 * ?t= が効かずに食い違うと、マーカーが黙ってタイル単位へ劣化したり、別テンプレの
 * スロット位置で盤面が描かれたりする（2026-07-30 報告）。黙って劣化させない。
 *
 * 例外の有無では検出できない: 4p_lostFleet のスロットは base_34p / 3p_lostFleet の
 * 上位集合なので、base の placement を渡しても buildLogicalMapFromPlacement は
 * 通ってしまう（実測: cells=190 の"正しく見える"論理マップができる）。
 * スロット集合そのものを比べる。正規の placement は全テンプレ・全方式・全シードで
 * テンプレのスロット集合と完全一致することを確認済み。
 */
const templateMismatch = React.useMemo(() => {
  if (!Array.isArray(placementForViewer) || placementForViewer.length === 0) return null;
  const want = new Set<string>(((template as any).slots ?? []).map((s: any) => String(s.slotId)));
  const got = new Set<string>(placementForViewer.map((p: any) => String(p.slotId)));
  if (want.size === got.size && [...got].every((id) => want.has(id))) return null;
  const missing = [...want].filter((id) => !got.has(id));
  const extra = [...got].filter((id) => !want.has(id));
  return { missing, extra };
}, [template, placementForViewer]);

/**
 * マーカー配列。(セル, 色) で必ず重複を潰す。
 *
 * 潰さないと同じセルに同じリングが何枚も重なる（中央の惑星は船接触・船星系・
 * ガイア・星系の複数軸に同時に該当するため、実測で1セルに最大12枚）。
 * 重なると点滅（opacity .32）が合成で打ち消され、外周だけ点滅して中央は
 * 点きっぱなしに見える（2026-07-30 報告の原因）。ラベルは束ねて全部出す。
 */
const markers = React.useMemo(() => {
  const byCellColor = new Map<string, BreakdownMarker & { slotId?: string; localKey?: string }>();
  for (const m of [...markSources.values()].flat()) {
    const id = `${m.key}|${m.color}`;
    const prev = byCellColor.get(id);
    if (prev) {
      const label = String(m.label ?? "");
      if (label && !String(prev.label ?? "").split("\n").includes(label)) {
        prev.label = prev.label ? `${prev.label}\n${label}` : label;
      }
      continue;
    }
    const t = cellKeyToTile.get(m.key);
    byCellColor.set(id, t ? { ...m, slotId: t.slotId, localKey: t.localKey } : { ...m });
  }
  return [...byCellColor.values()];
}, [markSources, cellKeyToTile]);
const markHashRef = React.useRef<string>("");
const curMarkHash = getPlacementHashForResult(displayResult);
React.useEffect(() => {
  if (markHashRef.current !== curMarkHash) {
    markHashRef.current = curMarkHash;
    setMarkSources((prev) => (prev.size ? new Map() : prev));
  }
}, [curMarkHash]);

//  function sumCounts(obj: any): number {
//    if (!obj || typeof obj !== "object") return 0;
//    return Object.values(obj).reduce((a: number, x: any) => a + (Number(x) || 0), 0);
//  }

//  function getBreakdown(r: RankedResult | null) {
//    return (r?.evaluation?.breakdown ?? r?.evaluation ?? null) as any;
//  }

  function getPlacementHashForResult(r: RankedResult | null) {
    const b = getBreakdown(r);
    return String(r?.placementHash ?? b?.placementHash ?? b?.audit?.placementHash ?? "-");
  }

  function getImbalanceSummary(r: RankedResult | null) {
    const b = getBreakdown(r);
    const metric = b?.imbalance?.metric ?? "-";
    const value = Number(b?.imbalance?.value ?? 0);
    return { metric, value };
  }

  function getOuterTouchCounts(r: RankedResult | null) {
    const b = getBreakdown(r);
    const outerBy = b?.audit?.outerCountByType ?? null;
    const touchBy = b?.audit?.touchCountByType ?? null;
    return {
      outerBy,
      touchBy,
      outerSum: sumCounts(outerBy),
      touchSum: sumCounts(touchBy),
    };
  }

  function getScoutSummary(r: RankedResult | null) {
    const b = getBreakdown(r);
    const scoutAudit = b?.audit?.scout ?? null;

    const radius = Number(scoutAudit?.radius ?? NaN);
    const distanceHistogram = scoutAudit?.distanceHistogram ?? null;
    const scoutPlanetCount = Number(scoutAudit?.scoutPlanetCount ?? 0) || 0;
    const extraByKind = scoutAudit?.extraByKind ?? null;
    
    const scoutAxis = b?.axesByType?.scout ?? scoutAudit?.byType ?? null;
    const scoutTotal = sumCounts(scoutAxis);

    return {
      radius: Number.isFinite(radius) ? radius : null,
      scoutTotal,
      distanceHistogram,
      scoutPlanetCount,
      extraByKind,
    };
  }


/** 停止ボタン: 連続検索のループを止め、実行中の検索も即時に中断する（途中結果は保存される） */
function handleStopSearch() {
  stopContinuousRef.current = true;
  setContinuousMode(false);
  stopSearchRef.current?.();
}

async function handleToggleContinuous() {
  if (continuousMode) {
    handleStopSearch();
    return;
  }

  stopContinuousRef.current = false;
  setContinuousMode(true);
  setContinuousRun(0);

  try {
    while (!stopContinuousRef.current) {
      setContinuousRun((n) => n + 1);
      await generateRankRef.current();
      await nextFrame();
    }
  } finally {
    stopContinuousRef.current = false;
    setContinuousMode(false);
    setContinuousRun(0);
  }
}


async function handleGenerateRank() {
    if (busy) return;

    setErrorMsg(null);
    setBusy(true);
    setStoppedAt(null);

    // keep current persisted lists while searching
    setProgressCurrent(0);
    setProgressBest(null);
    setHardFailBy({});

    await nextFrame();

    const seedStart = seedMode === "fixed" ? parseSeedStart(seed) : makeRandomSeedStart();

    // Same searchOptions shape/values as the previous direct runLogicalSearch(...)
    // call: trials/keepTop/seedStart/yieldEvery/hard/soft are unchanged, so a
    // given seedStart + params always produces the same results whether this
    // runs in the worker or (via fallback) on the main thread.
    const searchOptions = {
      trials,
      // ワーカーが返す上位は内訳込み（1 件 270KB）なので容量（1000）とは別に抑える。バケツへは検索のたびにマージして積む
      keepTop: Math.min(capacityActive, SEARCH_RESULT_KEEP_MAX),
      seedStart,
      yieldEvery: 50,
      // base_34p: 配置方法を渡す（LFでは省略）。H4/H5探査船は base では常に無効
      // （キー上はフィールド省略、実行時は明示的に NONE/false を渡す）。
      ...(isBase ? { placementMethod } : {}),
      hard: {
        minSameColorDist: 3,
        outerSameColorMax,
        centerMode: isBase ? ("NONE" as const) : centerMode,
        ...(maxConnectedPlanets > 0 ? { maxConnectedPlanets } : {}),
        ...(maxConnectedPlanets > 0 && h5IncludeScouts && !isBase ? { h5IncludeScouts: true } : {}),
      },
      soft: {
        ...(wRimGap > 0 ? { wRimGap } : {}),
        wScout,
        wScoutCore,
        scoutRadius,
        wImbalance,
        imbalanceMetric,
        wScoutByScoutKey: { twilight: wScoutS1, eclipse: wScoutS2, rebellion: wScoutS3, tfmars: wScoutS4 },
        wScoutCoreByScoutKey: { twilight: wScoutCoreS1, eclipse: wScoutCoreS2, rebellion: wScoutCoreS3, tfmars: wScoutCoreS4 },
        scoutCoreAttributionMode: scoutCoreAttribBest ? "best" : "all",
        ...prefSoft,
      },
    };

    try {
      // 結果バケツへの保存。最後の 1 回に加えて、ページが背景に回った瞬間（visibilitychange → hidden）に
      // 直近の途中結果の写し（500 件ごとに届く）を同じ手順で保存する（2026-10-11 ユーザー確定。Android で
      // 他アプリへの切替でページが破棄されても、直前までの候補が残るように）。500 件ごとの途中保存は
      // v1.6.6 で入れたが検索が遅くなった（IndexedDB 書込みと一覧の再描画が 30,000 件で 60 回、連続検索の
      // 切り替わりで待ち行列を消化）ので v1.6.7 で廃止（案 (b)）。失うのは最後の 1 回分だけなので、
      // 連続検索は検索件数を小さくして回す。保存は直列化し、最後の保存が必ず最後に走る
      const key = searchKey ?? (await sha256Hex(stableStringify(searchKeyParams)));
      // 検索中に条件（評価指数・人数・拡張・種族優遇など）を変えられても、この回の結果は開始時の条件の
      // バケツへ入れ、画面がその条件のときだけ一覧を更新する（2026-12-10。以前は別条件の候補が混ざった）
      const ctx: SearchSaveCtx = {
        key,
        params: searchKeyParams,
        paramsRaw: stableStringify(searchKeyParams),
        baseKeyRaw: stableStringify(baseKeyParams),
        templateId,
        keepTop,
        capacity: capacityActive,
      };
      // 検索を実行した条件を探索プロファイルの Map 部として登録する（無ければ「既定」を作る。2026-10-16）。
      bindMapToActiveProfile({ searchKey: key, paramsRaw: stableStringify(searchKeyParams), templateId }, DEFAULT_PROFILE_NAME[lang]);
      const toMapped = (list: any[]): RankedResult[] =>
        (list as any[]).map((x: any) => ({
          seed: String(x.seed),
          score: Number(x.score ?? 0),
          placement: (x as any).placement ?? [],
          placementHash: (x as any).placementHash,
          evaluation: { total: Number(x.score ?? 0), breakdown: x.breakdown, audit: x.audit },
        }));
      let persistChain: Promise<void> = Promise.resolve();
      let lastSnapshot: any[] | null = null;
      const enqueuePersist = (list: any[]) => {
        persistChain = persistChain.then(async () => { await persistResults(ctx, toMapped(list), false); }).catch((e) => console.warn("[board] partial save failed:", e));
      };
      const onHidden = () => {
        if (document.visibilityState === "hidden" && lastSnapshot && lastSnapshot.length > 0) enqueuePersist(lastSnapshot);
      };
      document.addEventListener("visibilitychange", onHidden);

      let lastDone = 0;
      let best: any[] = [];
      let diagnostics: any = null;
      let stopped: boolean | undefined;
      try {
        const r = await runSearchOffThread(
          templateId,
          searchOptions,
          (done, bestScore) => {
            lastDone = done;
            setProgressCurrent(done);
            // keep previous lists during searching; progress-only update
            setProgressBest(bestScore);
          },
          (stop) => {
            stopSearchRef.current = stop;
          },
          (mode) => setSearchMode(mode),
          (snap) => {
            // 写しを控えるだけ（背景に回った瞬間と停止時に使う）。検索中には保存しない
            lastSnapshot = snap;
          }
        );
        best = r.results;
        diagnostics = r.diagnostics;
        stopped = r.stopped;
      } finally {
        document.removeEventListener("visibilitychange", onHidden);
      }
      stopSearchRef.current = null;
      if (stopped) {
        // 停止ボタンで中断。途中結果は下でそのまま保存する（評価済みの候補なので扱いは同じ）
        setStoppedAt(lastDone);
      }

      const mappedFinal: RankedResult[] = toMapped(best);
      await persistChain;
      const shown = await persistResults(ctx, mappedFinal, true);

      if ((diagnostics as any)?.hardFailBy) setHardFailBy((diagnostics as any).hardFailBy);

      if (!stopped) setProgressCurrent(trials);
      setProgressBest(mappedFinal.length > 0 ? mappedFinal[0].score : null);

      if (shown && mappedFinal.length > 0) {
        setPlacementOverride(null);
        setSelectedPlacement(mappedFinal[0].placement ?? null);
        setSelectedSeedLabel(String(mappedFinal[0].seed));
        setSeed(String(mappedFinal[0].seed));
      }
    } catch (e: any) {
      console.error(e);
      setErrorMsg(e?.message ? String(e.message) : String(e));
    } finally {
      stopSearchRef.current = null;
      setBusy(false);
    }
  }

  /**
   * 検索結果を結果バケツへ保存して画面の一覧を更新する。final のときだけ先頭の候補を選択する
   * （途中保存で表示中の盤面が切り替わらないように）
   */
  async function persistResults(ctx: SearchSaveCtx, mappedFinal: RankedResult[], final: boolean): Promise<boolean> {
{
  const { key } = ctx;
  const now = Date.now();
  // 画面がまだ検索を始めた条件か。違えば画面の一覧（別条件）とは混ぜず、そのバケツを DB から読んでマージする
  const isCurrent = currentParamsRawRef.current === ctx.paramsRaw;

  const incoming: PersistedCandidate[] = mappedFinal.map((r) => {
    const placementHash = String((r as any).placementHash ?? computePlacementHash((r as any).placement ?? []));
    return {
      id: `${key}:${placementHash}`,
      searchKey: key,
      placementHash,
      seed: String((r as any).seed),
      score: Number((r as any).score ?? 0),
      rankValue: -Number((r as any).score ?? 0),
      placement: (r as any).placement ?? [],
      evaluation: slimEvaluation((r as any).evaluation ?? null),
      used: false,
      usedKey: 0,
      createdAt: now,
      updatedAt: now,
    };
  });

  const existing = isCurrent ? { active: activePersistedRef.current, used: usedPersistedRef.current } : await loadFromDb(key, ctx.capacity);
  const merged = mergeCandidates(key, existing.active, existing.used, incoming, ctx.capacity);
  await saveMergeToDb(key, merged);
  await upsertProfileToDb(key, {
    baseKeyRaw: ctx.baseKeyRaw,
    algoVersion: SEARCH_ALGO_VERSION,
    evalVersion: EVAL_VERSION,
    templateId: ctx.templateId,
    paramsRaw: ctx.paramsRaw,
    params: ctx.params as any,
    activeCount: merged.active.length,
    usedCount: merged.used.length,
    lastTopK: ctx.keepTop,
    updatedAt: Date.now(),
  });
  refreshProfiles();
  // 保存の間に条件が変わっていたら、画面（別条件の一覧と searchKey）には触れない
  if (!isCurrent || currentParamsRawRef.current !== ctx.paramsRaw) return false;

  // Running a search counts as "using" this condition: make it the profile
  // restored on next launch (auto-apply reads LAST_APPLIED_SEARCHKEY first).
  try {
    localStorage.setItem(LAST_APPLIED_SEARCHKEY, String(key));
  } catch {}

  setSearchKey(key);
  setSearchKeyRaw(ctx.paramsRaw);

  setActivePersisted(merged.active);
  setUsedPersisted(merged.used);

  // Keep refs in sync for continuous mode (avoid stale-closure merges).
  activePersistedRef.current = merged.active;
  usedPersistedRef.current = merged.used;

  setActiveResults(merged.active.map(toRankedResult));
  setUsedResults(merged.used.map(toRankedResult));
  setResultsMode("active");

  if (final && merged.active.length > 0) {
    const top = merged.active[0];
    setPlacementOverride(null);
    setSelectedPlacement(top.placement ?? null);
    setSelectedSeedLabel(String(top.seed));
    setSeed(String(top.seed));
  }
  return true;
}
  }

  const handleCopyFromOldVersion = React.useCallback(
    async (fromSearchKey: string) => {
      const key = searchKey;
      if (!key || !fromSearchKey) return;
      if (!confirm(t("confirmCopy"))) return;
      try {
        const now = Date.now();
        const db = await openDb();

        // Load all candidates for from/to searchKey (no capacity trimming here).
        const fromAll = await idbGetAllByIndex<PersistedCandidate>(db, STORE_CANDIDATES, "bySearchKey", IDBKeyRange.only(fromSearchKey));
        const toAll = await idbGetAllByIndex<PersistedCandidate>(db, STORE_CANDIDATES, "bySearchKey", IDBKeyRange.only(key));

        const fromActive = (fromAll ?? []).filter((c) => !c.used && Number(c.usedKey ?? 0) === 0);
        const fromUsed = (fromAll ?? []).filter((c) => !!c.used || Number(c.usedKey ?? 0) === 1);

        const toActive = (toAll ?? []).filter((c) => !c.used && Number(c.usedKey ?? 0) === 0);
        const toUsed = (toAll ?? []).filter((c) => !!c.used || Number(c.usedKey ?? 0) === 1);

        // 旧バージョンの候補は現バージョンの評価で作り直してから持ち込む（2026-10-03）。
        // 盤面の生成は不変なので placement から評価だけをやり直せる。評価が変わるバージョン
        // 上げ（eval_v3 の「開始地点＋到達加重」）でも、コピーした候補の順位と内訳が
        // 新しい結果と同じ物差しに乗る。再評価できないもの（placement 欠落）は従来どおり
        // 旧の値のまま持ち込む。
        const reevaluate = (c: PersistedCandidate): Partial<PersistedCandidate> => {
          const placement = (c as any)?.placement;
          if (!Array.isArray(placement) || placement.length === 0) return {};
          try {
            const lm = buildLogicalMapFromPlacement({ templateId, placement: placement as any });
            const extracted = extractForEval(lm as any, searchKeyParams.hard as any);
            const ev = evaluateSoft(extracted, searchKeyParams.soft as any);
            return {
              score: ev.score,
              rankValue: -ev.score,
              evaluation: slimEvaluation({ ...(c.evaluation ?? {}), score: ev.score, breakdown: ev.breakdown }),
            };
          } catch {
            return {};
          }
        };
        const incoming = [...fromActive, ...fromUsed].map((c) => ({
          ...c,
          ...reevaluate(c),
          id: `${key}:${c.placementHash}`,
          searchKey: key,
          updatedAt: now,
        }));

        const merged = mergeCandidates(key, toActive, toUsed, incoming, capacityActive);
        await saveMergeToDb(key, merged);

        // Record that candidates from `fromSearchKey` have been merged into `key`,
        // so the "old data available" banner stops offering this pair again
        // (even after a reload) while leaving the old profile/candidates intact.
        const prevProfile = await idbGetByKey<PersistedProfile>(db, STORE_PROFILES, key);
        const nextCopiedFromKeys = Array.from(
          new Set([...((prevProfile?.copiedFromKeys ?? []) as string[]).map((k) => String(k)), String(fromSearchKey)])
        );

        await upsertProfileToDb(key, {
          baseKeyRaw: stableStringify(baseKeyParams),
          algoVersion: SEARCH_ALGO_VERSION,
          evalVersion: EVAL_VERSION,
          templateId,
          paramsRaw: stableStringify(searchKeyParams),
          params: searchKeyParams as any,
          activeCount: merged.active.length,
          usedCount: merged.used.length,
          lastTopK: keepTop,
          updatedAt: now,
          copiedFromKeys: nextCopiedFromKeys,
        });

        refreshProfiles();

        // Hide the just-copied source from the banner immediately; any other
        // not-yet-copied old-version profiles remain visible.
        setOldVersionProfiles((prev) => prev.filter((p) => String(p.searchKey) !== String(fromSearchKey)));

        setActivePersisted(merged.active);
        setUsedPersisted(merged.used);
        setActiveResults(merged.active.map(toRankedResult));
        setUsedResults(merged.used.map(toRankedResult));

        // Keep selection stable; do not force switch tabs.
      } catch (e) {
        console.error(e);
        alert(String((e as any)?.message ?? e));
      }
    },
    [searchKey, capacityActive, baseKeyParams, templateId, searchKeyParams, keepTop, refreshProfiles, t]
  );

const viewList = React.useMemo(() => {
  return resultsMode === "active" ? activeResults.slice(0, keepTop) : usedResults;
}, [resultsMode, activeResults, usedResults, keepTop]);

const savedActiveCount = activePersisted.length;
const savedUsedCount = usedPersisted.length;

const handleMarkUsed = React.useCallback(
  async (placementHash: string) => {
    if (!searchKey) return;
    const now = Date.now();

    const act = activePersisted.slice();
    const usd = usedPersisted.slice();

    const idx = act.findIndex((c) => c.placementHash === placementHash);
    if (idx < 0) return;

    const moved: PersistedCandidate = { ...act[idx], used: true, usedKey: 1, usedAt: now, updatedAt: now };
    act.splice(idx, 1);
    usd.push(moved);

    const merged = mergeCandidates(searchKey, act, usd, [], capacityActive);
    await saveMergeToDb(searchKey, merged);
    await upsertProfileToDb(searchKey, {
      templateId,
      paramsRaw: searchKeyRaw,
      params: searchKeyParams as any,
      activeCount: merged.active.length,
      usedCount: merged.used.length,
      lastTopK: keepTop,
      updatedAt: Date.now(),
    });
    refreshProfiles();

    setActivePersisted(merged.active);
    setUsedPersisted(merged.used);
    setActiveResults(merged.active.map(toRankedResult));
    setUsedResults(merged.used.map(toRankedResult));

    // If the currently selected item became used, keep selection (it still exists),
    // but switch to Used view so it is visible.
    if (selectedSeedLabel && String(selectedSeedLabel) === String(moved.seed)) {
      setResultsMode("used");
    }
  },
  [searchKey, activePersisted, usedPersisted, capacityActive, selectedSeedLabel, templateId, searchKeyRaw, searchKeyParams, keepTop, refreshProfiles]
);

// ピン留めトグル（一覧タブ用、TODO ③）。バケット移動はせずフラグのみ更新。
// ピン留め中の active 行は容量剪定から保護される（persistence 側）。
const handleTogglePin = React.useCallback(
  async (placementHash: string) => {
    if (!searchKey) return;
    const now = Date.now();

    const act = activePersisted.slice();
    const usd = usedPersisted.slice();

    const flip = (arr: PersistedCandidate[]): boolean => {
      const idx = arr.findIndex((c) => c.placementHash === placementHash);
      if (idx < 0) return false;
      const next = !arr[idx].pinned;
      arr[idx] = {
        ...arr[idx],
        pinned: next,
        ...(next ? { pinnedAt: now } : { pinnedAt: undefined }),
        updatedAt: now,
      };
      return true;
    };
    if (!flip(act) && !flip(usd)) return;

    const merged = mergeCandidates(searchKey, act, usd, [], capacityActive);
    await saveMergeToDb(searchKey, merged);

    setActivePersisted(merged.active);
    setUsedPersisted(merged.used);
    setActiveResults(merged.active.map(toRankedResult));
    setUsedResults(merged.used.map(toRankedResult));
  },
  [searchKey, activePersisted, usedPersisted, capacityActive]
);

const pinnedHashes = React.useMemo(() => {
  const set = new Set<string>();
  for (const c of activePersisted) if (c.pinned) set.add(c.placementHash);
  for (const c of usedPersisted) if (c.pinned) set.add(c.placementHash);
  return set;
}, [activePersisted, usedPersisted]);

const handleRestore = React.useCallback(
  async (placementHash: string) => {
    if (!searchKey) return;
    const now = Date.now();

    const act = activePersisted.slice();
    const usd = usedPersisted.slice();

    const idx = usd.findIndex((c) => c.placementHash === placementHash);
    if (idx < 0) return;

    const moved: PersistedCandidate = { ...usd[idx], used: false, usedKey: 0, usedAt: undefined, updatedAt: now };
    usd.splice(idx, 1);
    act.push(moved);

    let merged = mergeCandidates(searchKey, act, usd, [], capacityActive);
    // 容量の圏外に落ちる候補は、戻した瞬間に DB から消えていた（見直し M5）。ピン留めして残す（ピンは容量の剪定から守られる）
    if (!moved.pinned && !merged.active.some((c) => c.placementHash === placementHash)) {
      act[act.length - 1] = { ...moved, pinned: true, pinnedAt: now };
      merged = mergeCandidates(searchKey, act, usd, [], capacityActive);
    }
    await saveMergeToDb(searchKey, merged);
    await upsertProfileToDb(searchKey, {
      templateId,
      paramsRaw: searchKeyRaw,
      params: searchKeyParams as any,
      activeCount: merged.active.length,
      usedCount: merged.used.length,
      lastTopK: keepTop,
      updatedAt: Date.now(),
    });
    refreshProfiles();

    setActivePersisted(merged.active);
    setUsedPersisted(merged.used);
    setActiveResults(merged.active.map(toRankedResult));
    setUsedResults(merged.used.map(toRankedResult));
    setResultsMode("active");
  },
  [searchKey, activePersisted, usedPersisted, capacityActive, templateId, searchKeyRaw, searchKeyParams, keepTop, refreshProfiles]
);

const handleDeleteUsed = React.useCallback(
  async (placementHash: string) => {
    if (!searchKey) return;

    const idx = usedPersisted.findIndex((c) => c.placementHash === placementHash);
    if (idx < 0) return;

    const id = usedPersisted[idx].id;

    const nextUsed = usedPersisted.slice();
    nextUsed.splice(idx, 1);

    const db = await openDb();
    await idbDeleteByIds(db, STORE_CANDIDATES, [id]);

    await upsertProfileToDb(searchKey, {
      templateId,
      paramsRaw: searchKeyRaw,
      params: searchKeyParams as any,
      activeCount: activePersisted.length,
      usedCount: nextUsed.length,
      lastTopK: keepTop,
      updatedAt: Date.now(),
    });
    refreshProfiles();

    setUsedPersisted(nextUsed);
    setUsedResults(nextUsed.map(toRankedResult));
  },
  [searchKey, usedPersisted, activePersisted, templateId, searchKeyRaw, searchKeyParams, keepTop, refreshProfiles]
);


  // 「詳細情報」を出さなくなったので、そこでしか使っていなかった要約
  // （getImbalanceSummary / getOuterTouchCounts / getScoutSummary /
  // getScoutCoreSummary）はここで作らない。関数自体は残してあるので、
  // 戻すときはこの行に呼び出しを足すだけでよい（2026-07-31）。

  // 用語集（英→日＋意味）
  // 用語集データは各ラベルの Hint ツールチップ（uiText の tip* キー）へ移行済み。

  // Mobile: show Top-K early; PC order remains unchanged.
  // 現在マップに表示中の結果のハッシュ（ランキング側に「表示中」バッジを出すため）。
  const showingHash = getPlacementHashForResult(displayResult) ?? "";
  const topKSection = (
  <div style={{ padding: 10, border: "1px solid #ddd", borderRadius: 8, overflow: isNarrow ? "visible" : "auto", flex: isNarrow ? "0 0 auto" : 1, minHeight: isNarrow ? "auto" : 0 }}>
    <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 8 }}>
    <div style={{ fontWeight: 700 }}>{t("topKLogical")}</div>
  
    <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
      <span style={{ fontSize: 12, opacity: 0.75 }}>
        {t("saved")}: {savedActiveCount} / {savedUsedCount}
      </span>
  
      <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12 }}>
        <input type="radio" checked={resultsMode === "active"} onChange={() => setResultsMode("active")} />
        <Hint label={t("resultsModeActive")} tip={t("tipResultsActive")} />
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12 }}>
        <input type="radio" checked={resultsMode === "used"} onChange={() => setResultsMode("used")} />
        <Hint label={t("resultsModeUsed")} tip={t("tipResultsUsed")} />
      </label>
    </div>
  </div>
  
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {busy ? (
        <div style={{ fontSize: 12, opacity: 0.7 }}>{t("searching")}</div>
      ) : null}
      {viewList.map((r, idx) => {
          const b = getBreakdown(r);
          const hashFull = getPlacementHashForResult(r) ?? "";
          const hash = hashFull ? String(hashFull).slice(0, 12) : "-";
          const isShowing = !!showingHash && String(hashFull) === String(showingHash);
  
          // 生スコアをそのまま表示（旧: 1000+rawScore の RankScore 表示。
          // 表示のみの変更でソート順・保存データは不変。ユーザー確定 2026-07-23）
          const rawScore = Number((r as any)?.score ?? 0);
  
          const totals = b?.planetTypeTotals ?? null;
  
          const items = PLANET_ORDER
            .map((k) => ({
              k,
              label: lang === "ja" ? PLANET_LABEL_JA[k] : k,
              v: Number((totals as any)?.[k] ?? 0),
            }))
            .sort((a, b) => b.v - a.v);
  
          const planetLine = items.map((it) => `${it.label}${it.v}`).join(" ");
  
          return (
            <div
              key={`${(r as any)?.seed ?? "seed"}-${idx}`}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  // Select this result
                  setPlacementOverride(null);
                  setErrorMsg(null);
                  setSelectedPlacement(
    Array.isArray((r as any)?.placement)
      ? ((r as any).placement as any[]).map((p: any) => ({ ...p }))
      : null
  );
                  const s = String((r as any)?.seed ?? "0");
                  setSelectedSeedLabel(s);
                  setSeed(s);
                }
              }}
              onClick={() => {
                // Select this result for both the board view and the "Current Logical Summary".
                setPlacementOverride(null);
                setErrorMsg(null);
                setSelectedPlacement(
    Array.isArray((r as any)?.placement)
      ? ((r as any).placement as any[]).map((p: any) => ({ ...p }))
      : null
  );
                const s = String((r as any)?.seed ?? "0");
                setSelectedSeedLabel(s);
                setSeed(s);
                if (isNarrow && narrowAutoDetail) {
                  // 詳細タブへ移り、最上部へ戻して盤面が見える位置に（2026-10-10 ユーザー要望）
                  selectNarrowTab("detail");
                  try {
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  } catch {}
                }
              }}
              style={{
                textAlign: "left",
                padding: "8px 10px",
                border: isShowing ? "2px solid #4a90d9" : "1px solid #e5e5e5",
                borderRadius: 8,
                background: isShowing ? "#eef6ff" : "white",
                cursor: "pointer",
              }}
            >
              <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
                <span style={{ fontWeight: 800, fontSize: 12 }}>
                  {pinnedHashes.has(String(hashFull)) ? "📌" : null}
                  {idx + 1}.
                </span>
                <span style={{ fontSize: 12 }}>
                  <span style={{ opacity: 0.7 }}>{t("rankScore")}:</span> {fmt0(rawScore)}
                </span>
                <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12 }}>
                  {hash}
                </span>

                <span style={{ marginLeft: "auto" }} />

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleTogglePin(String(hashFull));
                  }}
                  title={t("tipPin")}
                  style={{ padding: "2px 8px", fontSize: 12, border: "1px solid #ccc", borderRadius: 6, background: "white" }}
                >
                  {pinnedHashes.has(String(hashFull)) ? t("unpin") : t("pin")}
                </button>
                {resultsMode === "active" ? (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleMarkUsed(String(hashFull));
                    }}
                    title={t("tipMarkUsed")}
                    style={{ padding: "2px 8px", fontSize: 12, border: "1px solid #ccc", borderRadius: 6, background: "white" }}
                  >
                    {t("markUsed")}
                  </button>
                ) : (
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRestore(String(hashFull));
                      }}
                      style={{ padding: "2px 8px", fontSize: 12, border: "1px solid #ccc", borderRadius: 6, background: "white" }}
                    >
                      {t("restore")}
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteUsed(String(hashFull));
                      }}
                      style={{ padding: "2px 8px", fontSize: 12, border: "1px solid #f0b", borderRadius: 6, background: "white" }}
                    >
                      {t("delete")}
                    </button>
                  </div>
                )}
                {isShowing ? (
                  <span style={{ marginLeft: 10, fontSize: 11, fontWeight: 700, color: "#fff", background: "#4a90d9", borderRadius: 4, padding: "1px 6px" }}>
                    {t("showing")}
                  </span>
                ) : null}
              </div>
              <div style={{ fontSize: 12, marginTop: 2, opacity: 0.9 }}>{planetLine}</div>
            </div>
          );
        })}              </div>
  </div>
  );

  return (
    <>
    <style jsx global>{`
      /* PC: hide scrollbars but keep scroll (mouse wheel / trackpad) */
      @media (hover: hover) and (pointer: fine) {
        .pc-hide-scrollbar {
          scrollbar-width: none; /* Firefox */
          -ms-overflow-style: none; /* IE/Edge Legacy */
        }
        .pc-hide-scrollbar::-webkit-scrollbar {
          width: 0;
          height: 0;
          display: none; /* Chrome/Safari */
        }
      }
    `}</style>

    <div style={{ width: "100%", height: isNarrow ? "auto" : "100dvh", display: "flex", flexDirection: "column", overflow: isNarrow ? "visible" : "hidden", minHeight: isNarrow ? "100dvh" : 0 }}>
      {/* 共通バー（タブ・人数・拡張・言語を全タブ共通の固定位置に） */}
      <GlobalBar
        active="map"
        players={players}
        expansion={expansion}
        onSelect={applySharedSelection}
        lang={lang}
        onLang={changeLang}
        mapSize={mapSize}
        onMapSize={applyMapSize}
      />
      {/* 探索条件の帯（プロファイル・種族優遇・Map / Setup の登録状態。段階 1、2026-10-16） */}
      <ConditionBar
        page="map"
        lang={lang}
        lf={!isBase}
        currentMap={currentSearchProfileMap}
        onApplyMap={applySearchProfileMap}
        describeMap={describeSearchProfileMap}
        describeSetup={describeSearchProfileSetup}
      />

      {/* --- header --- */}
      {/* 狭い幅では見出しを出さず（タブが Map なので自明）、ボタン 3 つを 1 行に収める（2026-10-10 ユーザー確定 3-(a)） */}
      <div style={{ padding: isNarrow ? "8px 12px" : 12, display: "flex", gap: isNarrow ? 8 : 12, alignItems: "center", flexWrap: "wrap" }}>
        {isNarrow ? null : <div style={{ fontWeight: 700 }}>{t("title")}</div>}

        {/* 人数/拡張は共通バー（GlobalBar）へ移動。配置方法は表示設定行の右端。 */}

        {/* 検索中はボタンを強調色にし、2 つ目のボタンは単発・連続どちらでも「停止」になる（即時停止。2026-10-10） */}
        <button
          onClick={handleGenerateRank}
          disabled={busy || !mapSupported}
          style={{
            padding: isNarrow ? "6px 8px" : "6px 10px",
            fontWeight: 700,
            ...(busy ? { background: "#eef0ff", border: "1px solid #4453ff", color: "#2733cc" } : {}),
          }}
        >
          {busy ? t("searching") : t("runSearch")}
        </button>

        <button
          onClick={busy ? handleStopSearch : handleToggleContinuous}
          disabled={!mapSupported}
          title={busy ? undefined : t("tipContinuous")}
          style={{ padding: isNarrow ? "6px 8px" : "6px 10px", fontWeight: 700 }}
        >
          {busy ? t("stopSearch") : t("continuous")}
        </button>

          <button
            onClick={handleShareUrl}
            style={{ padding: isNarrow ? "6px 8px" : "6px 10px", fontWeight: 700 }}
          >
            {t("shareUrl")}
          </button>

          {shareUrl ? (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <input
                readOnly
                value={shareUrl}
                onFocus={(e) => e.currentTarget.select()}
                style={{ width: 260, maxWidth: "60vw", fontFamily: "monospace", fontSize: 12, padding: "4px 6px" }}
              />
              {shareCopied ? (
                <span style={{ fontSize: 12, color: "#080" }}>{t("shareUrlCopied")}</span>
              ) : null}
            </span>
          ) : null}

        {/* 進捗（2026-10-10 ユーザー確定 (i)）: 検索中は細いバーと 1 行。停止で中断したときはその旨を次の検索まで出す */}
        {busy ? (
          <div style={{ flexBasis: "100%", fontSize: 12, opacity: 0.85 }}>
            <div style={{ height: 4, background: "#e4e7ef", borderRadius: 2, overflow: "hidden", marginBottom: 3 }}>
              <div style={{ height: "100%", width: `${Math.min(100, Math.round((progressCurrent / Math.max(1, trials)) * 100))}%`, background: "#4453ff", transition: "width 0.2s" }} />
            </div>
            {t("searchingStatus")} {progressCurrent.toLocaleString()} / {trials.toLocaleString()}（{Math.min(100, Math.round((progressCurrent / Math.max(1, trials)) * 100))}%）・{t("best")} {progressBest != null ? progressBest.toFixed(1) : "-"}
            {continuousMode && continuousRun > 0 ? `・${lang === "ja" ? `連続 ${continuousRun} ${t("continuousRun")}` : `${t("continuousRun")} ${continuousRun}`}` : ""}
            {wakeLockOn ? `・${t("screenOn")}` : ""}
            {searchMode ? (
              <span style={{ marginLeft: 6, opacity: 0.6 }} title={lang === "ja" ? "検索の経路。worker ＝ ワーカー（即時停止）、worker-nosab ＝ ワーカー（停止は中断時点の直近 500 件まで）、main ＝ 本体スレッド" : "Search path"}>
                [{searchMode}]
              </span>
            ) : null}
          </div>
        ) : stoppedAt != null ? (
          <div style={{ flexBasis: "100%", fontSize: 12, opacity: 0.75 }}>{t("stoppedAt").replace("{done}", stoppedAt.toLocaleString())}</div>
        ) : null}

{/*
        <div style={{ fontSize: 12, opacity: 0.8 }}>
          templateId=<span style={{ fontFamily: "monospace" }}>{templateId}</span> / {t("progress")}: {progressCurrent}/{trials} (
          {Math.round(progressPct * 100)}%) / {t("best")}={progressBest ?? "-"}
          {selectedSeedLabel ? <span style={{ marginLeft: 10 }}>({t("selectedSeed")}={selectedSeedLabel})</span> : null}
        </div>
*/}
      </div>

      {/* --- ssot line --- */}
{/*
      <div style={{ padding: "0 12px 10px", fontSize: 12, opacity: 0.9, display: "flex", gap: 14, flexWrap: "wrap" }}>
        <div>
          {t("currentPlacementHash")}=<span style={{ fontFamily: "monospace", marginLeft: 6 }}>{currentHash}</span></div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <span>{t("hash")}:</span>
          <input
            ref={hashInputRef}
            value={hashIo}
            onChange={(e) => setHashIo(e.target.value)}
            placeholder={currentToken}
            style={{ width: 260, fontFamily: "monospace", fontSize: 12, padding: "2px 6px" }}
          />
          <button
            onClick={() => {
              const h = (hashIo ?? "").trim();
              if (!h) return;
              setUrlHash(h);
              applyHashToSelection(h);
            }}
            style={{ padding: "2px 8px", fontSize: 12, fontWeight: 700 }}
          >
            {t("apply")}
          </button>
          <button
            onClick={() => {
              setHashIo(String(currentToken));
              copyText(String(currentToken));
            }}
            style={{ padding: "2px 8px", fontSize: 12, fontWeight: 700 }}
          >
            {t("copy")}
          </button>
          <button
            onClick={() => {
              try {
                const url = new URL(window.location.href);
                copyText(url.toString());
              } catch {
                // ignore
              }
            }}
            style={{ padding: "2px 8px", fontSize: 12, fontWeight: 700 }}
          >
            {t("copyUrl")}
          </button>
        </div>
        <div>
          {t("searchSsot")}:
          {searchConfig ? (
            <span style={{ marginLeft: 8, fontFamily: "monospace" }}>
              {t("fixedLarge")}=[{searchConfig.fixedLargeIds.join(", ")}] / {t("littlePool")}=[{searchConfig.littleIds.join(", ")}] /{" "}
              {t("scoutCount")}={searchConfig.scoutCount}
            </span>
          ) : (
            <span style={{ marginLeft: 8, color: "crimson" }}>
              ({t("noSearchConfig")}) templateId=&quot;{templateId}&quot;
            </span>
          )}
        </div>
      </div>
*/}

      {/* 表示設定（表示のみ。検索/評価には影響しない）。
          2026-10-10 ユーザー確定 4-(a): 見出し「表示設定」を外し、チェックは短い文言（入出力／保存条件）、
          盤面表示は見出しなしのセレクトにして 375px で 1 行に収める。正式名はホバーに残す */}
      <div style={{ display: "flex", gap: 11, alignItems: "center", flexWrap: "wrap", padding: "0 12px 4px" }}>
        <label title={t("exportImportTitle")} style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12 }}>
          <input type="checkbox" checked={showImportExport} onChange={(e) => setShowImportExport(e.target.checked)} />
          <span>{t("exportImportShort")}</span>
        </label>

        <label title={t("savedConditions")} style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12 }}>
          <input type="checkbox" checked={showSavedConditions} onChange={(e) => setShowSavedConditions(e.target.checked)} />
          <span>{t("savedConditionsShort")}</span>
        </label>

        {/* 盤面の表示モード: 画像／セクタ番号＋向きの模式表示（2026-07-25 要望）。
            表示のみで検索・評価には影響しない。List と同じ localStorage キーを共有。 */}
        <label title={t("tileModeLabel")} style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12 }}>
          <select
            value={tileMode}
            onChange={(e) => {
              const v = e.target.value === "schematic" ? "schematic" : "image";
              setTileMode(v);
              try {
                localStorage.setItem("gaia_tile_mode", v);
              } catch {}
            }}
          >
            <option value="image">{t("tileImage")}</option>
            <option value="schematic">{t("tileSchematic")}</option>
          </select>
        </label>


        {/* 基本版のみ: 配置方法（検索キーに影響する設定。上段からの移動は
            基本版/LF切替でボタン位置がズレないようにするため、2026-07-24） */}
        {isBase ? (
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12 }}>
            <span>{t("placementMethod")}</span>
            <Help k="placementMethod" lang={lang} />
            <select
              value={placementMethod}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (v === 1 || v === 2 || v === 3) {
                  setPlacementMethod(v);
                  try {
                    localStorage.setItem("gaia_search_placement_method", String(v));
                  } catch {}
                }
              }}
            >
              <option value={1}>{t("method1")}</option>
              <option value={2}>{t("method2")}</option>
              <option value={3}>{t("method3")}</option>
            </select>
          </label>
        ) : null}

      </div>

      {/* Export / Import */}
      {showImportExport ? <LocalExportImportPanel /> : null}

      {showSavedConditions ? (
        <div style={{ border: "1px solid #ddd", borderRadius: 10, padding: 10, margin: "0 12px 10px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
            <div style={{ fontWeight: 800 }}>{t("savedConditions")}</div>

            {/* 保存済み条件は起動時に自動適用されるので、既定値から始め直す入口を置く */}
            <button
              onClick={() => {
                if (!confirm(t("confirmResetConditions"))) return;
                resetConditionsToDefaults();
              }}
              title={t("resetConditionsTip")}
              style={{ padding: "4px 10px", fontSize: 12, fontWeight: 700 }}
            >
              {t("resetConditions")}
            </button>

            <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <div style={{ fontSize: 12, opacity: 0.8 }}>{t("filter")}</div>
              <input
                value={profileQuery}
                onChange={(e) => setProfileQuery(e.target.value)}
                placeholder={t("filterPlaceholder")}
                style={{ width: 320, maxWidth: "70vw" }}
              />

              <select value={profileTemplateFilter} onChange={(e) => setProfileTemplateFilter(e.target.value)} style={{ fontSize: 12 }}>
                <option value="">{t("templateAll")}</option>
                {Array.from(new Set((savedProfiles ?? []).map((p) => String(((p.params as any)?.templateId ?? p.templateId ?? "")).trim()).filter(Boolean))).map(
                  (tid) => (
                    <option key={tid} value={tid}>
                      {templateLabel(tid, lang)}
                    </option>
                  )
                )}
              </select>

              <button
                onClick={() => {
                  setProfileQuery("");
                  setProfileTemplateFilter("");
                }}
                style={{ padding: "4px 8px", fontSize: 12 }}
              >
                {t("clear")}
              </button>
            </div>
          </div>

          {filteredSavedProfiles.length === 0 ? (
            <div style={{ fontSize: 12, opacity: 0.7 }}>-</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {filteredSavedProfiles.map((p) => {
                const params = (p.params ?? null) as any;
                const hasParams = !!params;
                const tid = String(params?.templateId ?? p.templateId ?? "");
                // 内部名（templateId）をそのまま出さず表示名に変換（⑤ 2026-07-24）
                const title = tid ? templateLabel(tid, lang) : "-";

                const hardSummary = hasParams
                  ? `${t("hard")}: ${t("outerSameColorMax")}=${String(params?.hard?.outerSameColorMax ?? "-")}, ${t("centerMode")}=${String(
                      params?.hard?.centerMode ?? "-"
                    )}, ${t("maxConnectedPlanets")}=${String(params?.hard?.maxConnectedPlanets ?? 0)}, ${t("h5IncludeScouts")}=${String(
                      !!params?.hard?.h5IncludeScouts
                    )}`
                  : `${t("legacyUnknown")}`;

                const fourShips = (o: any) =>
                  ["twilight", "eclipse", "rebellion", "tfmars"]
                    .map((k, i) => String(o?.[k] ?? o?.[`S${i + 1}`] ?? "-"))
                    .join("/");
                const shipsLegend = lang === "ja" ? "トワ/エク/リベ/TF" : "tw/ec/rb/tf";
                // 端の罰点: eval_v4 からは欠けマス罰点1つ、eval_v3 までは最外周/外周の2つ
                const rimSummary =
                  params?.soft?.wRimGap != null || (params?.soft?.wOuter == null && params?.soft?.wTouch == null)
                    ? `${t("wRimGap")}=${String(rimGapToInput(Number(params?.soft?.wRimGap ?? 0)))}`
                    : `${t("wOuter")}=${String(params?.soft?.wOuter ?? "-")}, ${t("wTouch")}=${String(params?.soft?.wTouch ?? "-")}`;
                const softSummary = hasParams
                  ? `${t("soft")}: ${rimSummary}, ` +
                    `${t("wScout")}[${shipsLegend}]=${fourShips(params?.soft?.wScoutByScoutKey)}, ` +
                    `${t("wScoutCore")}[${shipsLegend}]=${fourShips(params?.soft?.wScoutCoreByScoutKey)}` +
                    `${params?.soft?.scoutCoreAttributionMode === "best" ? `, ${t("scoutCoreAttribBest")}` : ""}, ` +
                    `${t("scoutRadiusLabel")}=${String(params?.soft?.scoutRadius ?? "-")}`
                  : null;

                const isEditing = editingProfileKey === p.searchKey;
                const displayName = (p as any).name ? String((p as any).name) : t("unnamed");

                return (
                  <div
                    key={p.searchKey}
                    style={{
                      border: "1px solid #ddd",
                      borderRadius: 10,
                      padding: 8,
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      flexWrap: "wrap",
                    }}
                  >
                    <div style={{ flex: "1 1 520px", minWidth: 280 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <div style={{ fontSize: 12, fontWeight: 800 }}>{title}</div>
                        <div style={{ fontSize: 12, opacity: 0.85 }}>{t("conditionName")}:</div>

                        {isEditing ? (
                          <>
                            <input
                              value={editingProfileName}
                              onChange={(e) => setEditingProfileName(e.target.value)}
                              placeholder={t("namePlaceholder")}
                              style={{ width: 320, maxWidth: "70vw" }}
                            />
                            <button
                              onClick={async () => {
                                const nextName = editingProfileName.trim();
                                await upsertProfileToDb(p.searchKey, { name: nextName ? nextName : null, updatedAt: Date.now() } as any);
                                await refreshProfiles();
                                setEditingProfileKey(null);
                              }}
                              style={{ padding: "4px 8px", fontSize: 12 }}
                            >
                              {t("saveName")}
                            </button>
                            <button
                              onClick={() => {
                                setEditingProfileKey(null);
                              }}
                              style={{ padding: "4px 8px", fontSize: 12 }}
                            >
                              {t("cancelName")}
                            </button>
                          </>
                        ) : (
                          <>
                            <div style={{ fontSize: 12, fontWeight: 700 }}>{displayName}</div>
                            <button
                              onClick={() => {
                                setEditingProfileKey(p.searchKey);
                                setEditingProfileName((p as any).name ? String((p as any).name) : "");
                              }}
                              style={{ padding: "4px 8px", fontSize: 12 }}
                            >
                              {t("editName")}
                            </button>
                          </>
                        )}
                      </div>

                      <div style={{ fontSize: 12, opacity: 0.85, marginTop: 2 }}>{hardSummary}</div>
                      {softSummary ? <div style={{ fontSize: 12, opacity: 0.85, marginTop: 2 }}>{softSummary}</div> : null}
                      <div style={{ fontSize: 12, opacity: 0.85, marginTop: 2 }}>{t("algoVersion")}={String(params?.algoVersion ?? p.algoVersion ?? "-")} / {t("evalVersion")}={String(params?.evalVersion ?? p.evalVersion ?? "-")}</div>
                      {/* searchKey（生テキスト）は表示せずホバーで確認（⑤ 2026-07-24） */}
                      <div style={{ fontSize: 12, opacity: 0.85, marginTop: 4 }} title={p.searchKey}>
                        {t("saved")}={p.activeCount} / {t("resultsModeUsed")}={p.usedCount}
                      </div>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
  <button
    disabled={!hasParams}
    onClick={() => applySavedProfile(p, { importPref: true })}
    style={{ padding: "6px 10px" }}
  >
    {t("applyCondition")}
  </button>

  <button
    onClick={async () => {
      if (!confirm(t("confirmDeleteMeta"))) return;
      try {
        await deleteProfileOnlyFromDb(p.searchKey);
      } catch {}
      await refreshProfiles();
    }}
    style={{ padding: "6px 10px", fontSize: 12 }}
  >
    {t("deleteMeta")}
  </button>

  <button
    onClick={async () => {
      if (!confirm(t("confirmDeleteAll"))) return;
      try {
        await deleteProfileAndAllMapsFromDb(p.searchKey);
      } catch {}
      if (searchKey === p.searchKey) {
        setActivePersisted([]);
        setUsedPersisted([]);
        setSelectedPlacement(null);
        setSelectedSeedLabel(null);
      }
      await refreshProfiles();
    }}
    style={{ padding: "6px 10px", fontSize: 12 }}
  >
    {t("deleteAll")}
  </button>
</div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      {oldVersionProfiles.length > 0 ? (
        <div style={{ marginTop: 10, marginBottom: 10, padding: 10, border: "1px solid #dd0", borderRadius: 10, background: "#ffe" }}>
          <div style={{ fontWeight: 800, marginBottom: 6 }}>{t("oldDataAvailable")}</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {oldVersionProfiles.map((p) => (
              <div key={p.searchKey} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <div style={{ fontSize: 12, opacity: 0.9 }}>
                  {t("copyFrom")}: <span style={{ fontFamily: "monospace" }}>{String(p.algoVersion ?? "-")}</span> /{" "}
                  <span style={{ fontFamily: "monospace" }}>{String(p.evalVersion ?? "-")}</span> &nbsp; (active={p.activeCount}, used={p.usedCount})
                </div>
                <button
                  onClick={() => handleCopyFromOldVersion(p.searchKey)}
                  style={{ padding: "4px 8px", fontSize: 12, fontWeight: 700 }}
                >
                  {t("copy")}
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

{/*
        Main split view
        - Left (map): allow overflow/scroll so the board image is never clipped on small screens.
        - Right (results): make the whole panel scrollable so ranked maps are always reachable.
        Layout-only changes; no logic changes.
      */}
      <div style={{ display: "flex", flex: isNarrow ? "0 0 auto" : 1, minHeight: isNarrow ? "auto" : 0, overflow: isNarrow ? "visible" : "hidden", flexDirection: isNarrow ? "column" : "row-reverse", gap: isNarrow ? 12 : 0 }}>
        {/* Left: Map */}
        <div
          className={!isNarrow ? "noScrollbar" : undefined}
          style={{
            position: "relative",
            flexGrow: isNarrow ? 0 : 1,
            flexShrink: 0,
            // Keep the map usable even when the viewport is between the narrow
            // breakpoint (1180px) and ~1500px. flexBasis is set to the same
            // value as minWidth (480, not 0): with flexBasis 0 the combined
            // preferred size (0 + results' 1080) stays below the container
            // width across the whole 1180-1560px range, so flexbox never
            // enters the "shrink" resolution pass and the results pane (whose
            // flexGrow is 0) never actually shrinks - only this minWidth clamp
            // would fire, and the layout would overflow instead of the
            // results pane giving up space. Using 480 as the basis makes the
            // combined preferred size 1560, so shrinking kicks in as soon as
            // the container drops below that, and the results pane (flexShrink: 1)
            // absorbs the deficit down to its own 640 floor.
            flexBasis: isNarrow ? "auto" : 480,
            minWidth: isNarrow ? 0 : 480,
            display: "flex",
            flexDirection: "column",
            // Mobile: do not make the map itself a scroll container; let the page scroll instead.
            // Desktop: the SVG fits-to-container (preserveAspectRatio meet) so vertical
            // scroll is never needed; disable it (2026-07-24 ユーザー要望). 横方向のみ念のため auto。
            overflowX: isNarrow ? "hidden" : "auto",
            overflowY: "hidden",
            WebkitOverflowScrolling: isNarrow ? undefined : "touch",
            // Mobile: allow the browser to handle vertical pan gestures for page scrolling.
            touchAction: isNarrow ? "pan-y" : undefined,
            // 狭い幅: 50dvh（旧 60dvh）。下のタブの中身が初期表示で見えるように（2026-10-10）
            height: isNarrow ? "50dvh" : "auto",
            minHeight: isNarrow ? 300 : 0,
          }}
        >
          <div style={{ flex: 1, minHeight: 0, overflow: "visible" }}>
            <MapBoardViewer
              template={template as any}
              placement={placementForViewer}
              sectorById={sectorById as any}
              sectorImgById={sectorImgById}
              imgOffsetBySlotId={imgOffsetBySlotId as any}
              rotOffsetsBySlotId={rotOffsetsBySlotId as any}
              scaleByAccepts={{ LARGE: 1.02, MIDDLE: 0.93, SMALL: 1.1 }}
              boundsPad={isNarrow ? 40 : 65}
              zoom={isNarrow ? 0.85 : 1.0}
              showToolbar={false}
              // マップは固定表示（ドラッグ/パン無効、ツールバー廃止、2026-07-24 ユーザー要望）。
              disablePan
              markers={markers}
              tileMode={tileMode}
            />
          </div>

          {templateMismatch ? (
            <div
              style={{
                margin: "6px 10px 0",
                padding: "6px 8px",
                border: "1px solid #d9822b",
                borderRadius: 6,
                background: "#fff6e8",
                color: "#8a4b00",
                fontSize: 12,
                lineHeight: 1.5,
              }}
            >
              ⚠ {t("templateMismatch")}
              <div style={{ fontFamily: "monospace", fontSize: 11, opacity: 0.8, marginTop: 2 }}>
                templateId={templateId} / 不足={templateMismatch.missing.join(",") || "-"} / 余剰=
                {templateMismatch.extra.join(",") || "-"}
              </div>
            </div>
          ) : null}

          {errorMsg ? <div style={{ padding: 10, color: "crimson", fontSize: 13, whiteSpace: "pre-wrap" }}>{errorMsg}</div> : null}
        </div>

        {/* Right: Results */}
        <div
          style={{
            width: isNarrow ? "100%" : 880,
            flexGrow: isNarrow ? 1 : 0,
            // Narrowed 1080->880 so the map gets more room (2026-07-25 要望)。
            // 詳細表は overflowX:auto の内包スクロールなのでペインを広げず、
            // 880-24(padding) = 856 >= 詳細表の最大幅 760 で通常は横スクロール無し。
            // 480px の地図フロアが要求すれば minWidth 600 まで縮む。
            flexShrink: isNarrow ? 0 : 1,
            flexBasis: isNarrow ? "auto" : 880,
            minWidth: isNarrow ? undefined : 600,
            minHeight: 0,
            borderRight: isNarrow ? "none" : "1px solid #ddd",
            borderTop: isNarrow ? "1px solid #ddd" : "none",
            // Desktop: outer hidden, inner scroll. Mobile: let the page scroll (no nested scroll).
            overflow: isNarrow ? "visible" : "hidden",
            display: "flex",
            flexDirection: "column",
          }}
        >
          <div
            style={{
              padding: 12,
              display: "flex",
              flexDirection: "column",
              gap: 10,
              flex: isNarrow ? "0 0 auto" : 1,
              minHeight: isNarrow ? "auto" : 0,
              overflowY: isNarrow ? "visible" : "auto",
              WebkitOverflowScrolling: isNarrow ? undefined : "touch",
            }}
          >
            {isNarrow ? (
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                {(["candidates", "detail", "conditions"] as const).map((tab) => {
                  const on = narrowTab === tab;
                  const label = tab === "candidates" ? t("narrowTabCandidates") : tab === "detail" ? t("narrowTabDetail") : t("narrowTabConditions");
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
                <label style={{ marginLeft: "auto", display: "flex", gap: 4, alignItems: "center", fontSize: 11, opacity: 0.8 }}>
                  <input
                    type="checkbox"
                    checked={narrowAutoDetail}
                    onChange={(e) => {
                      setNarrowAutoDetail(e.target.checked);
                      try {
                        localStorage.setItem("gaia_board_narrow_auto_detail", e.target.checked ? "1" : "0");
                      } catch {}
                    }}
                  />
                  {t("narrowAutoDetail")}
                </label>
              </div>
            ) : (
              <div style={{ fontWeight: 700 }}>{t("logicalResults")}</div>
            )}

            {isNarrow && narrowTab === "candidates" ? topKSection : null}

            {/* Current logical summary（狭い幅では「詳細」タブ） */}
            <div style={{ padding: 10, border: "1px solid #ddd", borderRadius: 8, display: isNarrow && narrowTab !== "detail" ? "none" : undefined }}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>{t("currentLogicalSummary")}</div>

              {/* 「詳細情報」（seed/placementHash・生スコア・偏り・各軸の素の合計）は
                  開発中の確認用で、いまはユーザーが見る情報ではないので出さない
                  （2026-07-31 要望）。値の出どころ（curImb / curOT / curScout /
                  curScoutCore）は残してあるので、必要になったらここへ戻せる。 */}

              {displayResult ? (
                // 常に開いた状態（折りたたみは 2026-10-10 に廃止。閉じると何も残らないのでユーザー要望で不要）。
                // 表示は displayResult に基づき、条件変更で結果バケットが空になっても直近結果を保持して
                // パネルが縮まない（位置不変）。2026-07-24。
                <div style={{ marginTop: 10 }}>
                  <div style={{ fontSize: 12, opacity: 0.85, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    {/* 列は種別ごと（eval_v7）。画面の列名は 母星 / 他色 / 緑 / 紫（/ 拡張星）。基本版は拡張星の列を出さない */}
                    <span>
                      {isBase
                        ? lang === "ja"
                          ? "種族別の内訳（母星 / 他色 / 緑 / 紫 / 評価）"
                          : "By faction (home / other / gaia / transdim / total)"
                        : lang === "ja"
                          ? "種族別の内訳（母星 / 他色 / 緑 / 紫 / 拡張星 / 評価）"
                          : "By faction (home / other / gaia / transdim / ext. / total)"}
                      <Help k="breakdown" lang={lang} />
                    </span>
                    {/* 列セレクタの開閉（2026-10-10 ユーザー確定 1-(a)。普段は使わないので畳んでおく） */}
                    <button
                      type="button"
                      onClick={() => {
                        setBreakdownColsOpen((v) => {
                          try {
                            localStorage.setItem("gaia_board_breakdown_cols_open", v ? "0" : "1");
                          } catch {}
                          return !v;
                        });
                      }}
                      style={{ marginLeft: "auto", fontSize: 11, padding: "1px 8px", borderRadius: 6, border: "1px solid #ccc", background: breakdownColsOpen ? "#eef0ff" : "#fff", color: breakdownColsOpen ? "#2733cc" : "#555", cursor: "pointer" }}
                    >
                      {lang === "ja" ? "列を選ぶ" : "Columns"}
                    </button>
                  </div>
                  <div style={{ marginTop: 8, display: breakdownColsOpen ? "flex" : "none", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
                      <span style={{ fontSize: 12, fontWeight: 700, opacity: 0.85 }}>
                        {lang === "ja" ? "詳細表表示" : "Table columns"}
                      </span>

                      {/* 列セレクタ: 種別ごとの列（eval_v7）。原始・小惑星は LF だけ */}
                      {(
                        [
                          ["total", "評価", "total", "colTotal"],
                          ["own", "母星", "home", "colOwn"],
                          ["other", "他色", "other", "colOther"],
                          ["gaia", "緑（ガイア）", "gaia", "colGaia"],
                          ["transdim", "紫（次元横断）", "transdim", "colTransdim"],
                          ...(isBase ? [] : [["extra", "拡張星（原始・小惑星）", "ext. (proto/asteroid)", "colExtra"] as const]),
                        ] as ReadonlyArray<readonly [string, string, string, HelpKey]>
                      ).map(([k, ja, en, helpKey]) => (
                        <label key={k} style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12 }}>
                          <input
                            type="checkbox"
                            checked={(breakdownCols as any)[k]}
                            onChange={(e) => setBreakdownCol(k, e.target.checked)}
                          />
                          <span>{lang === "ja" ? ja : en}</span>
                          <Help k={helpKey} lang={lang} />
                        </label>
                      ))}
                    </div>

                    <div style={{ marginTop: 8 }}><ColorBreakdownTable breakdown={displayBreakdown} cols={breakdownCols} lang={lang} isBase={isBase} onMark={onMark} activeSources={activeSources} compact={isNarrow} /></div>
                </div>
              ) : null}

              {/* 生の breakdown(JSON) 詳細はユーザー向けでないため非表示（2026-07-24 ユーザー要望）。 */}
              {displayResult ? null : (
                <div style={{ marginTop: 6, fontSize: 12, opacity: 0.7 }}>{t("noCurrentResult")}</div>
              )}
            </div>

            {/* 用語集パネルは各ラベルのホバーヒント（Hint）へ置換済み（⑤承認済み、2026-07-24） */}

            {/* 条件（試行回数・表示件数・ハード制約・評価指数）。狭い幅では「条件」タブ。
                display: none で隠すだけなので入力の状態は保たれる */}
            <div style={{ display: isNarrow && narrowTab !== "conditions" ? "none" : "flex", flexDirection: "column", gap: 10 }}>
            {/* Controls */}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span>{t("trials")}</span>
                <Help k="trials" lang={lang} />
                <input
                  type="number"
                  value={trials}
                  min={1}
                  max={200000}
                  onChange={(e) => changeTrials(Math.max(1, Math.min(200000, Number(e.target.value) || 1)))}
                  style={{ width: 100 }}
                />
              </label>

              <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span>{t("topK")}</span>
                <Help k="topK" lang={lang} />
                <input
                  type="number"
                  value={keepTop}
                  min={1}
                  max={200}
                  onChange={(e) => setKeepTop(Math.max(1, Math.min(200, Number(e.target.value) || 1)))}
                  style={{ width: 80 }}
                />
              </label>

              <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span>{t("capacity")}</span>
                <Help k="capacity" lang={lang} />
                <input
                  type="number"
                  value={mapCapacity}
                  min={MAP_CAPACITY_MIN}
                  max={MAP_CAPACITY_MAX}
                  step={100}
                  onChange={(e) => {
                    const v = Math.max(MAP_CAPACITY_MIN, Math.min(MAP_CAPACITY_MAX, Math.floor(Number(e.target.value)) || MAP_CAPACITY_MIN));
                    setMapCapacity(v);
                    try {
                      localStorage.setItem(LS_MAP_CAPACITY, String(v));
                    } catch {}
                  }}
                  style={{ width: 80 }}
                />
              </label>

              {/* 検索中は画面を消さない（Screen Wake Lock。2026-10-11） */}
              <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={keepAwake}
                  onChange={(e) => {
                    setKeepAwake(e.target.checked);
                    try {
                      localStorage.setItem("gaia_board_keep_awake", e.target.checked ? "1" : "0");
                    } catch {}
                  }}
                />
                <span>{t("keepAwake")}</span>
                <Help k="keepAwake" lang={lang} />
              </label>
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <div style={{ fontWeight: 700, fontSize: 12 }}>
                <span>{t("hard")}</span>
                <Help k="hard" lang={lang} />
              </div>

              <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span>{t("outerSameColorMax")}</span>
                <Help k="outerSameColorMax" lang={lang} />
                <input
                  type="number"
                  value={outerSameColorMax}
                  min={0}
                  max={9}
                  onChange={(e) => setOuterSameColorMax(Math.max(0, Math.min(9, Number(e.target.value) || 0)))}
                  style={{ width: 60 }}
                />
              </label>

              <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span>{t("maxConnectedPlanets")}</span>
                <Help k="maxConnectedPlanets" lang={lang} />
                <input
                  type="number"
                  value={maxConnectedPlanets}
                  min={0}
                  max={999}
                  onChange={(e) => setMaxConnectedPlanets(Math.max(0, Math.min(999, Number(e.target.value) || 0)))}
                  style={{ width: 60 }}
                />
              </label>

              {!isBase ? (
                <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input
                    type="checkbox"
                    checked={h5IncludeScouts}
                    onChange={(e) => setH5IncludeScouts(e.target.checked)}
                  />
                  <span>{t("h5IncludeScouts")}</span>
                  <Help k="h5IncludeScouts" lang={lang} />
                </label>
              ) : null}

              {!isBase ? (
                <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <span>{t("centerMode")}</span>
                  <Help k="centerMode" lang={lang} />
                  <select
                    value={centerMode}
                    onChange={(e) =>
                      setCenterMode(
                        e.target.value as "NONE" | "CENTER_7_9" | "CENTER_8" | "CENTER_7_8"
                      )
                    }
                  >
                    {centerModeOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>

            <details style={{ marginTop: 10 }}>
              <summary style={{ cursor: "pointer", fontSize: 12, opacity: 0.9 }}>
                {t("soft")}
              </summary>
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>

              {/* --- 基本軸: outer / touch (+ LF は scout radius)。薄背景のセルで表状に --- */}
              <div>
                <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 6 }}>
                  <span>{t("soft")}</span>
                  <Help k="soft" lang={lang} />
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
                  {/* 欠けマス罰点（eval_v4）。入力は10倍の整数（＝角の惑星1つぶん）。
                      クリックで最外周・外周の両方の惑星をマークする */}
                  <label {...evalCellProps("rim:*", "rim")}>
                    <span>
                      {t("wRimGap")}
                      <Help k="wRimGap" lang={lang} />
                    </span>
                    <input
                      type="number"
                      value={rimGapToInput(wRimGap)}
                      min={0}
                      max={50}
                      step={1}
                      onChange={(e) => setWRimGap(rimGapFromInput(e.target.value))}
                      style={{ width: 60 }}
                    />
                  </label>
                  {!isBase ? (
                    <label style={EVAL_CELL}>
                      <span>
                        {t("radius")}
                        <Help k="scoutRadius" lang={lang} />
                      </span>
                      <input
                        type="number"
                        value={scoutRadius}
                        min={1}
                        max={12}
                        onChange={(e) => setScoutRadius(Math.max(1, Math.min(12, Number(e.target.value) || 1)))}
                        style={{ width: 60 }}
                      />
                    </label>
                  ) : null}
                </div>
              </div>

              {/* eval_v6 までの「ガイア・星系を有効化」とガイア距離 2 / 3・星系の入力欄は eval_v7 で廃止。
                  固有値（10）と種別の係数は定数（reachCost.ts の UNIFIED_VALUE。内訳表の列ヘッダのホバーに説明）。 */}

              {/* --- スカウト重み（LFのみ）: 船接触と船星系を見出しで分け、セルの名前は船名だけ
                     （2026-10-10 ユーザー要望。「船接触(トワイライト)」だと狭い幅で 1 文字ずつ縦に折れていた）。
                     列は広い幅 4・狭い幅 2。2026-07-24 の「同じ船が縦に並ぶ」配置から変更 --- */}
              {!isBase ? (
                <div style={{ borderTop: "1px dashed #ddd", paddingTop: 8 }}>
                  {(
                    [
                      ["scout", t("wScout"), "wScout", [wScoutS1, wScoutS2, wScoutS3, wScoutS4], [setWScoutS1, setWScoutS2, setWScoutS3, setWScoutS4]],
                      ["scoutCore", t("wScoutCore"), "wScoutCore", [wScoutCoreS1, wScoutCoreS2, wScoutCoreS3, wScoutCoreS4], [setWScoutCoreS1, setWScoutCoreS2, setWScoutCoreS3, setWScoutCoreS4]],
                    ] as ReadonlyArray<readonly [MarkAxis, string, HelpKey, number[], Array<(v: number) => void>]>
                  ).map(([axis, title, helpKey, values, setters]) => (
                    <div key={axis} style={{ marginBottom: 8 }}>
                      <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 6 }}>
                        <span>{title}</span>
                        <Help k={helpKey} lang={lang} />
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: isNarrow ? "repeat(2, minmax(0, 1fr))" : "repeat(4, minmax(0, 1fr))", gap: 8, alignItems: "start" }}>
                        {(["twilight", "eclipse", "rebellion", "tfmars"] as const).map((ship, i) => (
                          <label key={ship} {...evalCellProps(`${axis}:${ship}`, axis, { scoutId: ship })}>
                            <span>{lang === "ja" ? SHIP_LABEL[ship].ja : SHIP_LABEL[ship].en}</span>
                            <input type="number" value={values[i]} min={0} max={20} onChange={(e) => setters[i](Number(e.target.value) || 0)} style={{ width: 56, flex: "0 0 auto" }} />
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                  <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 8 }}>
                    <label style={{ display: "flex", gap: 8, alignItems: "center", gridColumn: "1 / -1", flexWrap: "wrap", marginTop: 2 }}>
                      <input type="checkbox" checked={scoutCoreAttribBest} onChange={(e) => setScoutCoreAttribBest(e.target.checked)} />
                      <span>{t("scoutCoreAttribBest")}</span>
                      <Help k="scoutCoreAttribBest" lang={lang} />
                    </label>
                  </div>
                </div>
              ) : null}

              <div style={{ width: "100%", borderTop: "1px dashed #ddd", marginTop: 8, paddingTop: 8 }}>
                <div style={{ fontWeight: 700, fontSize: 12 }}>
                  <span>{t("factionPreference")}</span>
                  <Help k="factionPreference" lang={lang} />
                </div>

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 6 }}>
                  <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <span>{t("wFactionPref")}</span>
                    <Help k="wFactionPref" lang={lang} />
                    <input
                      type="number"
                      value={wFactionPref}
                      min={0}
                      max={100}
                      onChange={(e) => setWFactionPref(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                      style={{ width: 60 }}
                    />
                  </label>

                  <span style={{ fontSize: 12, opacity: 0.75 }}>{t("factionPrefNote")}</span>
                </div>

                {/* 種族ごとの値は探索条件の帯（上部）で編集する（2026-10-16）。ここは検索キーに入る値の表示だけ
                    （背景は母星色。内訳表と同じ配色） */}
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6, alignItems: "center" }}>
                  {Object.keys(factionPref).length === 0 ? (
                    <span style={{ fontSize: 12, opacity: 0.6 }}>{t("factionPrefNone")}</span>
                  ) : (
                    FACTIONS.filter((f) => factionPref[f.id]).map((f) => {
                      const v = Number(factionPref[f.id] ?? 0);
                      return (
                        <span
                          key={f.id}
                          style={{
                            display: "inline-flex",
                            gap: 6,
                            alignItems: "center",
                            background: PLANET_INPUT_BG[f.color as PlanetTypeKey] ?? EXTRA_INPUT_BG[f.color] ?? undefined,
                            border: "1px solid rgba(0,0,0,0.15)",
                            borderRadius: 6,
                            padding: "2px 6px",
                            fontSize: 12,
                          }}
                        >
                          <span style={{ fontWeight: 700 }}>{lang === "ja" ? f.labelJa : f.labelEn}</span>
                          <span style={{ fontVariantNumeric: "tabular-nums" }}>{v > 0 ? `+${v}` : String(v)}</span>
                        </span>
                      );
                    })
                  )}
                  <span style={{ fontSize: 11, opacity: 0.6 }}>{t("factionPrefSameColorNote")}</span>
                </div>
              </div>
            </div>
            </details>
            </div>

            {isNarrow ? null : topKSection}

          </div>
        </div>
      </div>
    </div>
    </>
  );
}

  function getScoutCoreSummary(r: RankedResult | null) {
    const b = (r as any)?.evaluation?.breakdown ?? null;
    const a = b?.audit?.scoutCore ?? null;

    const radius = 2;
    const byType = a?.byType ?? null;
    const distanceHistogram = a?.distanceHistogram ?? null;
    const extraByKind = a?.extraByKind ?? null;
    const perScoutPlanet = a?.perScoutPlanet ?? null;
    const coreHits = a?.coreHits ?? null;

    const totalCore = byType ? sumCounts(byType) : 0;
    const totalExtra =
      extraByKind && typeof extraByKind === "object"
        ? Object.values(extraByKind).reduce((acc: number, v: any) => acc + (Number(v) || 0), 0)
        : 0;

    return {
      radius,
      totalCore,
      totalExtra,
      byType,
      distanceHistogram,
      extraByKind,
      perScoutPlanet,
      coreHits,
    };
  }