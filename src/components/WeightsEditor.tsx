// src/components/WeightsEditor.tsx
"use client";

// 重み CSV をスマホ（Android）から編集するためのページ（2026-08-06）。
//
// 値の正本は data/weights/*.csv。この画面は**アプリに焼き込まれた表を初期値として
// 読み、変わったセルだけを差分テキストで出す**。CSV そのものは書き換えない
// （持ち帰った差分を scripts/apply_weight_edits.py で反映する）。
//
// レイアウトは幅 375px を前提にしている。行見出し＋6列がぎりぎり収まる寸法なので、
// セル幅（CELL_W）を広げるときは実機幅で確かめること。

import React from "react";
import Link from "next/link";
import {
  FACTION_SHORT_JA,
  WEIGHT_TABLES,
  axesOfTile,
  factionsFor,
  lfReviewHint,
  weightTableOf,
  type WeightAxis,
  type WeightTableId,
  type WeightTile,
} from "@/gaia/eval/weightTables";
import {
  EMPTY_EDITS,
  MULTIPLIERS,
  baseKey,
  baseSameAsBase,
  baseValueOf,
  cellKey,
  collectDiffs,
  effectiveStoredValue,
  finalValueOf,
  formatDiffs,
  matrixKey,
  rawMultiplierOf,
  sameAsBase,
  scaleToLf,
  storedValue,
  type WeightEdits,
} from "@/gaia/eval/weightEdits";
import type { FactionId } from "@/gaia/eval/factionWeights";
import { SHIP_IDS, SHIP_LABEL, type ShipId } from "@/gaia/setup/types";
import { WEIGHT_REVIEW, WEIGHT_REVIEW_DATE, type ReviewItem } from "@/gaia/eval/weightReview";
import {
  REVIEW_LS_KEY,
  applyReviewDecisions,
  itemVersionForTile,
  itemsForTile,
  locateTile,
  reviewCellSlot,
  reviewCounts,
  reviewNotes,
  type ReviewDecision,
  type ReviewDecisions,
} from "@/gaia/eval/weightReviewEdits";
import { ReviewCards, ReviewList } from "./WeightReviewPanel";

const LS_KEY = "gaia_weight_edits";
// 「このタイルは見た」の記録。編集とは別キーにしてあるので、差分を CSV へ反映して
// 「全消去」を押してもチェックは残る（どこまで進んだかの記録は消したくないため）。
const LS_REVIEWED = "gaia_weight_reviewed";
// 「全消去」は誤タップで全編集が飛ぶため、2段階（アーム→確定）にする。
// アーム状態は放置すると意図せぬ誤確定になり得るので一定時間で自動解除する。
const CLEAR_ARM_MS = 4000;

// 幅の目安（2026-08-06 に実測して詰めた）。行見出し62＋基準30＋セル40×6＝332px、
// 外側の padding 12px を足して 344px。360px 幅の端末でも横スクロールが出ない。
// **枠線は幅に含める**（box-sizing: border-box）—— content-box のままだと
// セルごとに 2px ずつ増えて、宣言366pxに対し371px描画され12pxはみ出していた。
const HEAD_W = 62;
const CELL_W = 40;
const BASE_W = 30;
/** グリッドのセル共通。枠線を幅へ含めないと列の合計が合わない。 */
const BORDER_BOX: React.CSSProperties = { boxSizing: "border-box" };

/**
 * 拡張版で「通常版と同じ値」＝コピーしてきたまま見直していないセルの地色
 * （2026-08-14 追加）。選択の青・変更の緑と混ざらない橙にしてある。
 */
const COPIED_BG = "#fff3e0";
/**
 * 同じくコピーのままだが、**拡張の要素で価値が動くはずのタイル**
 * （`LF_REVIEW_HINTS`）のセル。優先して見直す先なので橙とは別の色相にする
 * —— 濃淡の差だとスマホの小さいセルで見分けが付かない。
 */
const LF_HINT_BG = "#ffe3ec";

/** 行の左端に出す母星色（SetupView の色帯と同じ系統）。 */
const HOME_BG: Record<string, string> = {
  BLACK: "#7a7a7a",
  BLUE: "#2b7fe0",
  BROWN: "#9c6b34",
  ORANGE: "#f0951f",
  RED: "#e23b3b",
  WHITE: "#c8c8c8",
  YELLOW: "#e8c400",
  PROTO: "#3d8cb5",
  ASTEROID: "#9c4a8f",
};

/**
 * 船ボードの画像（public/ships/）。note の記事の画像を元ファイルの形式のまま置いて
 * あるので拡張子が船ごとに違う。差し替えるときはここも合わせる。
 */
const SHIP_IMG_SRC: Record<ShipId, string> = {
  twilight: "/ships/twilight.png",
  eclipse: "/ships/eclipse.png",
  rebellion: "/ships/rebellion.jpg",
  tfmars: "/ships/tfmars.jpg",
};

type Mode = "matrix" | "tile";

type Sel =
  | { kind: "matrix"; faction: FactionId; axis: string }
  | { kind: "cell"; tile: string; axis: string; faction: FactionId }
  | { kind: "base"; tile: string; faction: FactionId }
  | null;

export default function WeightsEditor() {
  const [tableId, setTableId] = React.useState<WeightTableId>("advanced_tech");
  const [lf, setLf] = React.useState(true);
  const [mode, setMode] = React.useState<Mode>("matrix");
  const [tileIdx, setTileIdx] = React.useState(0);
  const [edits, setEdits] = React.useState<WeightEdits>(EMPTY_EDITS);
  const [sel, setSel] = React.useState<Sel>(null);
  const [showDiff, setShowDiff] = React.useState(false);
  /** 船の画像の拡大表示（タップした船。もう一度タップで閉じる）。 */
  const [shipZoom, setShipZoom] = React.useState<ShipId | null>(null);
  /** 整合性レビューの採否（提案 id → 採用/見送り/対応済み）。別キーで持ち、全消去では消えない。 */
  const [reviewDecisions, setReviewDecisions] = React.useState<ReviewDecisions>({});
  const [reviewOpen, setReviewOpen] = React.useState(false);
  /** 展開しているレビューカードの id。 */
  const [reviewExpanded, setReviewExpanded] = React.useState<string | null>(null);
  /** 根拠のタイルへ飛ぶ前の位置（「戻る」用）。 */
  const [backStack, setBackStack] = React.useState<
    Array<{ tableId: WeightTableId; lf: boolean; mode: Mode; tileIdx: number; expanded: string | null }>
  >([]);
  /** `${table}:${exp}:${tile}` → 確認済み。 */
  const [reviewed, setReviewed] = React.useState<Record<string, true>>({});
  /** 「全消去」の2段階確認: 1回目のタップでアームし、一定時間内の2回目で確定する。 */
  const [clearArmed, setClearArmed] = React.useState(false);
  const clearArmTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => {
    if (clearArmTimer.current) clearTimeout(clearArmTimer.current);
  }, []);

  // 復元は起動時の1回だけ。書き込みは操作ハンドラ側で行う（Strict Mode の
  // 二重実行で復元前の既定値が保存を上書きしないようにするため）。
  React.useEffect(() => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<WeightEdits>;
        setEdits({
          matrix: parsed.matrix ?? {},
          base: parsed.base ?? {},
          cell: parsed.cell ?? {},
          value: parsed.value ?? {},
        });
      }
      const rawReviewed = localStorage.getItem(LS_REVIEWED);
      if (rawReviewed) setReviewed(JSON.parse(rawReviewed) as Record<string, true>);
      const rawReview = localStorage.getItem(REVIEW_LS_KEY);
      if (rawReview) setReviewDecisions(JSON.parse(rawReview) as ReviewDecisions);
    } catch {
      /* 壊れていたら既定のまま始める */
    }
  }, []);

  const meta = weightTableOf(tableId);
  const factions = React.useMemo(() => factionsFor(lf), [lf]);
  const tiles = React.useMemo(() => meta.tiles(lf), [meta, lf]);
  const axes = React.useMemo(() => meta.axes(lf), [meta, lf]);
  const hasAxis = axes.length > 0;
  const tile: WeightTile | undefined = tiles[Math.min(tileIdx, tiles.length - 1)];
  // 列は**タイルごと**に引く（2026-08-29）。tile_weights の LF船だけ行で違い、
  // 金枠同盟は4隻・拡張の基本技術は3隻・ブースターや遺物は列なし。
  const tileAxes = React.useMemo(
    () => (tile ? axesOfTile(meta, tile.id, lf) : []),
    [meta, tile, lf],
  );
  // いま画面に出ている列が船なら、その船の画像をグリッドの上に並べる（2026-09-13）。
  // 列が船になるのは tile_weights の拡張版だけ（一括＝4隻、タイル＝そのタイルが乗る船）。
  const shipCols = React.useMemo(() => {
    const cols = mode === "matrix" ? axes : tileAxes;
    return cols
      .map((a) => a.key)
      .filter((k): k is ShipId => (SHIP_IDS as readonly string[]).includes(k));
  }, [mode, axes, tileAxes]);

  // いま開いているタイルに関わるレビューの提案と、その提案が触るセル（枠を点線にする）。
  const reviewItemsHere = React.useMemo(
    () => (tile ? itemsForTile(tile.id, lf, WEIGHT_REVIEW) : []),
    [tile, lf],
  );
  const reviewKeys = React.useMemo(() => {
    const out = new Set<string>();
    if (!tile) return out;
    for (const it of reviewItemsHere) {
      for (const c of it.cells) {
        if (c.tile === tile.id && c.lf === lf) out.add(reviewCellSlot(c).key);
      }
    }
    return out;
  }, [reviewItemsHere, tile, lf]);

  const commit = React.useCallback((next: WeightEdits) => {
    setEdits(next);
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(next));
    } catch {
      /* 保存できなくても編集は続けられる */
    }
  }, []);

  // ---- 整合性レビュー（2026-09-20） ----------------------------------------

  const commitDecisions = (next: ReviewDecisions) => {
    setReviewDecisions(next);
    try {
      localStorage.setItem(REVIEW_LS_KEY, JSON.stringify(next));
    } catch {
      /* 保存できなくても採否は画面に残る */
    }
  };

  /** 採否を記録し、採用の値を編集へ反映する（見送り・未定なら採用で書いた値を外す）。 */
  const decideReview = (item: ReviewItem, decision: ReviewDecision | null) => {
    const next = { ...reviewDecisions };
    if (decision === null) delete next[item.id];
    else next[item.id] = decision;
    commitDecisions(next);
    commit(applyReviewDecisions(edits, next));
  };

  /**
   * 根拠のタイルへ飛ぶ。いまの位置を積んでおき「戻る」で帰れるようにする。
   * preferLf はどちらの版で開くか（省略時はいまの版。一覧から提案を開くときは、
   * その提案が書く版を渡す —— 通常版だけの提案を拡張版で開くとカードが出ない。
   * 2026-09-27 に P05〜P11 が「反映画面が見当たらない」となった原因）。
   */
  const jumpToTile = (targetTileId: string, preferLf: boolean = lf) => {
    const loc = locateTile(targetTileId, preferLf);
    if (!loc) return;
    setBackStack((s) => [...s, { tableId, lf, mode, tileIdx, expanded: reviewExpanded }]);
    setTableId(loc.table);
    setLf(loc.lf);
    setMode("tile");
    setTileIdx(loc.index);
    setSel(null);
    setReviewOpen(false);
    setReviewExpanded(null);
  };

  const goBack = () => {
    const prev = backStack[backStack.length - 1];
    if (!prev) return;
    setBackStack((s) => s.slice(0, -1));
    setTableId(prev.tableId);
    setLf(prev.lf);
    setMode(prev.mode);
    setTileIdx(prev.tileIdx);
    setSel(null);
    setReviewExpanded(prev.expanded);
  };

  const reviewCount = React.useMemo(() => reviewCounts(reviewDecisions), [reviewDecisions]);

  const diffs = React.useMemo(() => collectDiffs(edits), [edits]);
  // 指定内容も添える（差分の値だけでは、基準値を変えたのか倍率を指定したのかを
  // 後から区別できないため）。
  const diffText = React.useMemo(
    () => formatDiffs(diffs, edits, reviewNotes(reviewDecisions)),
    [diffs, edits, reviewDecisions],
  );

  // 表・版を変えたらタイル選択と選択セルを戻す（並びが変わるため）。
  const switchTable = (id: WeightTableId) => {
    setTableId(id);
    setTileIdx(0);
    setSel(null);
    if (weightTableOf(id).axes(lf).length === 0) setMode("tile");
  };
  const switchLf = (v: boolean) => {
    setLf(v);
    setTileIdx(0);
    setSel(null);
  };

  // ---- 値の書き込み --------------------------------------------------

  const setMatrix = (faction: FactionId, axis: string, mul: number) => {
    const key = matrixKey(tableId, lf, faction, axis);
    const next = { ...edits, matrix: { ...edits.matrix } };
    if (mul === 100) delete next.matrix[key];
    else next.matrix[key] = mul;
    commit(next);
  };

  const setCell = (tileId: string, axis: string, faction: FactionId, mul: number | null) => {
    const key = cellKey(tableId, lf, tileId, axis, faction);
    // 倍率を押したら、レビュー採用の「値そのもの」は外す（そうしないと倍率が効かない）。
    const next = { ...edits, cell: { ...edits.cell }, value: { ...edits.value } };
    delete next.value[key];
    if (mul === null) delete next.cell[key];
    else next.cell[key] = mul;
    commit(next);
  };

  /** レビュー採用で入った「値そのもの」だけを外す（倍率は触らない）。 */
  const clearExact = (tileId: string, axis: string, faction: FactionId) => {
    const key = cellKey(tableId, lf, tileId, axis, faction);
    const next = { ...edits, value: { ...edits.value } };
    delete next.value[key];
    commit(next);
  };

  const setBase = (tileId: string, faction: FactionId, value: number | null) => {
    const key = baseKey(tableId, lf, tileId, faction);
    const next = { ...edits, base: { ...edits.base } };
    if (value === null) delete next.base[key];
    else next.base[key] = value;
    commit(next);
  };

  /** 1回目のタップ＝アーム、`CLEAR_ARM_MS` 以内の2回目＝確定。他は自動解除。 */
  const clearAll = () => {
    if (!clearArmed) {
      setClearArmed(true);
      if (clearArmTimer.current) clearTimeout(clearArmTimer.current);
      clearArmTimer.current = setTimeout(() => setClearArmed(false), CLEAR_ARM_MS);
      return;
    }
    if (clearArmTimer.current) clearTimeout(clearArmTimer.current);
    setClearArmed(false);
    commit({ matrix: {}, base: {}, cell: {}, value: {} });
    setSel(null);
  };

  /**
   * 拡張版の全タイル・全軸へ通常版の値をコピーする（対象は通常版にもいる種族のみ、
   * 拡張種族＝LF専用種族は触らない）。基準値をそのままコピーし、軸の倍率は
   * 「通常版でのその軸の最終値 ÷ 通常版の基準値」を% へ丸めて複製することで、
   * 拡張版の基準値が通常版と違っていても列差の形を保つ。
   */
  const copyBaseToLf = () => {
    const baseTileIds = new Set(meta.tiles(false).map((t) => t.id));
    const commonTiles = meta.tiles(true).filter((t) => baseTileIds.has(t.id));
    const commonFactions = factionsFor(false);
    if (commonTiles.length === 0) return;
    if (
      !window.confirm(
        `${meta.ja}の拡張版へ通常版の値をコピーします（対象タイル${commonTiles.length}枚 × 種族${commonFactions.length}）。` +
          "拡張版でいま入力中の値は上書きされます。よろしいですか？",
      )
    )
      return;

    const nextBase = { ...edits.base };
    const nextCell = { ...edits.cell };
    // レビュー採用の「値そのもの」は倍率より優先されるので、残すとコピーした値が効かない（確認の文言「上書きされます」と
    // 食い違っていた。見直し S10）。コピーするセルのぶんは外す
    const nextValue = { ...edits.value };
    // 通常版に無い軸（拡張版だけの「25点」「3船」）はコピー元が無いので触らない。
    const copyAxisKeys = meta.axes(false).map((a) => a.key);
    for (const t of commonTiles) {
      for (const f of commonFactions) {
        // 素点が版で違うタイル（TS3）は比を掛ける。倍率は基準値との比なので不変。
        const baseVp = scaleToLf(meta, t.id, baseValueOf(meta, edits, false, t.id, f.id));
        nextBase[baseKey(tableId, true, t.id, f.id)] = baseVp;
        for (const axisKey of copyAxisKeys) {
          const baseFinal = finalValueOf(meta, edits, false, t.id, axisKey, f.id);
          const rawVp = baseValueOf(meta, edits, false, t.id, f.id);
          const mul = rawVp === 0 ? 0 : Math.round((baseFinal / rawVp) * 100);
          const ck = cellKey(tableId, true, t.id, axisKey, f.id);
          nextCell[ck] = mul;
          delete nextValue[ck];
        }
      }
    }
    commit({ ...edits, base: nextBase, cell: nextCell, value: nextValue });
    setSel(null);
  };

  // ---- 確認済みチェック ------------------------------------------------

  const reviewKey = (tileId: string) => `${tableId}:${lf ? "lf" : "base"}:${tileId}`;
  const isReviewed = (tileId: string) => reviewed[reviewKey(tileId)] === true;
  const reviewedCount = tiles.filter((t) => isReviewed(t.id)).length;

  /** 表の選択ボタンに出す進捗（いま選んでいる版のぶん）。 */
  const progress = React.useMemo(() => {
    const exp = lf ? "lf" : "base";
    const out: Record<string, { done: number; total: number }> = {};
    for (const t of WEIGHT_TABLES) {
      const list = t.tiles(lf);
      out[t.id] = {
        done: list.filter((x) => reviewed[`${t.id}:${exp}:${x.id}`]).length,
        total: list.length,
      };
    }
    return out;
  }, [lf, reviewed]);

  const toggleReviewed = (tileId: string) => {
    const key = reviewKey(tileId);
    const next = { ...reviewed };
    if (next[key]) delete next[key];
    else next[key] = true;
    setReviewed(next);
    try {
      localStorage.setItem(LS_REVIEWED, JSON.stringify(next));
    } catch {
      /* 保存できなくてもチェック自体は画面に残る */
    }
  };

  // ---- 見た目の部品 --------------------------------------------------

  const factionCell = (f: (typeof factions)[number]) => (
    <div
      style={{
        ...BORDER_BOX,
        width: HEAD_W,
        minWidth: HEAD_W,
        display: "flex",
        alignItems: "center",
        gap: 3,
        fontSize: 10,
        padding: "0 2px",
        borderRight: "1px solid #eee",
        position: "sticky",
        left: 0,
        background: "#fff",
        zIndex: 1,
      }}
    >
      <span
        style={{
          width: 4,
          height: 14,
          borderRadius: 2,
          background: HOME_BG[f.color] ?? "#ccc",
          flex: "0 0 auto",
        }}
      />
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {FACTION_SHORT_JA[f.id] ?? f.labelJa}
      </span>
    </div>
  );

  const headerRow = (extra?: React.ReactNode, cols: WeightAxis[] = axes) => (
    <div style={{ display: "flex", position: "sticky", top: 0, background: "#fff", zIndex: 2 }}>
      <div
        style={{
          ...BORDER_BOX,
          width: HEAD_W,
          minWidth: HEAD_W,
          position: "sticky",
          left: 0,
          background: "#fff",
          borderRight: "1px solid #eee",
          zIndex: 1,
        }}
      />
      {extra}
      {cols.map((a) => (
        <div
          key={a.key}
          style={{
            ...BORDER_BOX,
            width: CELL_W,
            minWidth: CELL_W,
            textAlign: "center",
            fontSize: 10,
            fontWeight: 700,
            padding: "3px 0",
            borderBottom: "1px solid #ddd",
          }}
        >
          {a.ja}
        </div>
      ))}
    </div>
  );

  const isSel = (s: Sel, want: Sel) => JSON.stringify(s) === JSON.stringify(want);

  /**
   * 「通常版と同じ値」のセルの地色。拡張版タブでだけ点く。
   * 拡張で価値が動くはずのタイル（`LF_REVIEW_HINTS`）は別色にして優先度を出す。
   */
  const copiedBgOf = (same: boolean, tileId: string | undefined) =>
    !lf || !same ? undefined : tileId && lfReviewHint(tileId) ? LF_HINT_BG : COPIED_BG;

  const cellBox = (
    content: React.ReactNode,
    selected: boolean,
    changed: boolean,
    onClick: () => void,
    dim?: boolean,
    /** 「通常版と同じ値」のときの地色。違うなら undefined。 */
    copiedBg?: string,
    /** 整合性レビューの提案が触るセル（枠を点線にする）。 */
    marked?: boolean,
  ) => (
    <button
      type="button"
      onClick={onClick}
      style={{
        ...BORDER_BOX,
        width: CELL_W,
        minWidth: CELL_W,
        height: 26,
        fontSize: 11,
        fontWeight: changed ? 700 : 400,
        color: dim ? "#aaa" : changed ? "#1a7f37" : "#222",
        background: selected ? "#dfe4ff" : changed ? "#eefaf0" : (copiedBg ?? "#fff"),
        border: "1px solid " + (selected ? "#4453ff" : "#eee"),
        outline: marked ? "1px dashed #b0457a" : undefined,
        outlineOffset: -3,
        padding: 0,
        cursor: "pointer",
      }}
    >
      {content}
    </button>
  );

  // ---- マトリクス ----------------------------------------------------

  const matrixGrid = (
    <div style={{ overflowX: "auto" }}>
      <div style={{ minWidth: HEAD_W + axes.length * CELL_W }}>
        {headerRow()}
        {factions.map((f) => (
          <div key={f.id} style={{ display: "flex", height: 26 }}>
            {factionCell(f)}
            {axes.map((a) => {
              const mul = edits.matrix[matrixKey(tableId, lf, f.id, a.key)];
              const want: Sel = { kind: "matrix", faction: f.id, axis: a.key };
              return (
                <React.Fragment key={a.key}>
                  {/* 未指定は「−」。100 と出すと「基準値に揃える」の意味に見えるため。 */}
                  {cellBox(
                    mul === undefined ? "−" : String(mul),
                    isSel(sel, want),
                    mul !== undefined,
                    () => setSel(isSel(sel, want) ? null : want),
                    mul === undefined,
                  )}
                </React.Fragment>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );

  // ---- タイル --------------------------------------------------------

  const tileGrid = tile ? (
    <div style={{ overflowX: "auto" }}>
      <div style={{ minWidth: HEAD_W + BASE_W + tileAxes.length * CELL_W }}>
        {headerRow(
          <div
            style={{
              ...BORDER_BOX,
              width: BASE_W,
              minWidth: BASE_W,
              textAlign: "center",
              fontSize: 9,
              fontWeight: 700,
              padding: "3px 0",
              borderBottom: "1px solid #ddd",
            }}
          >
            基準
          </div>,
          tileAxes,
        )}
        {factions.map((f) => {
          const base = baseValueOf(meta, edits, lf, tile.id, f.id);
          const baseEdited = edits.base[baseKey(tableId, lf, tile.id, f.id)] !== undefined;
          const baseCopiedBg = copiedBgOf(baseSameAsBase(meta, edits, tile.id, f.id), tile.id);
          const baseWant: Sel = { kind: "base", tile: tile.id, faction: f.id };
          return (
            <div key={f.id} style={{ display: "flex", height: 26 }}>
              {factionCell(f)}
              <button
                type="button"
                onClick={() => setSel(isSel(sel, baseWant) ? null : baseWant)}
                style={{
                  ...BORDER_BOX,
                  width: BASE_W,
                  minWidth: BASE_W,
                  height: 26,
                  fontSize: 11,
                  fontWeight: baseEdited ? 700 : 400,
                  color: baseEdited ? "#1a7f37" : "#666",
                  background: isSel(sel, baseWant) ? "#dfe4ff" : (baseCopiedBg ?? "#fafafa"),
                  border: "1px solid " + (isSel(sel, baseWant) ? "#4453ff" : "#eee"),
                  outline: reviewKeys.has(baseKey(tableId, lf, tile.id, f.id))
                    ? "1px dashed #b0457a"
                    : undefined,
                  outlineOffset: -3,
                  padding: 0,
                  cursor: "pointer",
                }}
              >
                {base}
              </button>
              {tileAxes.map((a) => {
                // 船の上書きが無いセルは基準値として見せる（2026-09-19）。
                const now = effectiveStoredValue(meta, lf, tile.id, a.key, f.id);
                const next = finalValueOf(meta, edits, lf, tile.id, a.key, f.id);
                const want: Sel = { kind: "cell", tile: tile.id, axis: a.key, faction: f.id };
                const key = cellKey(tableId, lf, tile.id, a.key, f.id);
                const overridden =
                  edits.cell[key] !== undefined || edits.value[key] !== undefined;
                return (
                  <React.Fragment key={a.key}>
                    {cellBox(
                      <span style={{ textDecoration: overridden ? "underline" : "none" }}>
                        {next}
                      </span>,
                      isSel(sel, want),
                      now !== next,
                      () => setSel(isSel(sel, want) ? null : want),
                      false,
                      copiedBgOf(sameAsBase(meta, edits, tile.id, a.key, f.id), tile.id),
                      reviewKeys.has(key),
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  ) : null;

  /** 軸の無い表（ブースター他）は「タイル × 種族」を1枚のグリッドで出す。 */
  const flatGrid = (
    <div style={{ overflowX: "auto" }}>
      <div style={{ minWidth: HEAD_W + 60 }}>
        {factions.map((f) => {
          const want: Sel = { kind: "base", tile: tile?.id ?? "", faction: f.id };
          const base = tile ? baseValueOf(meta, edits, lf, tile.id, f.id) : 0;
          const now = tile ? storedValue(meta, lf, tile.id, "", f.id) : 0;
          return (
            <div key={f.id} style={{ display: "flex", height: 26 }}>
              {factionCell(f)}
              {cellBox(
                base,
                isSel(sel, want),
                base !== now,
                () => setSel(isSel(sel, want) ? null : want),
                false,
                copiedBgOf(!!tile && sameAsBase(meta, edits, tile.id, "", f.id), tile?.id),
                !!tile && reviewKeys.has(baseKey(tableId, lf, tile.id, f.id)),
              )}
            </div>
          );
        })}
      </div>
    </div>
  );

  // ---- 船の画像 --------------------------------------------------------

  /**
   * 列が船のときだけ、グリッドの上に船ボードのサムネイルを並べる（2026-09-13）。
   * 画像は SHIP_IMG_SRC（public/ships/）。
   * 選択中のセルの船は青く、タップで拡大（もう一度タップで閉じる）。
   * 画像が無いときは枠と名前だけ残し、壊れた画像アイコンは出さない。
   */
  const shipImgSrc = (id: ShipId) => SHIP_IMG_SRC[id];
  const zoomedShip = shipZoom && shipCols.includes(shipZoom) ? shipZoom : null;
  const shipStrip =
    shipCols.length > 0 ? (
      <div style={{ padding: "0 8px 6px" }}>
        <div style={{ display: "flex", gap: 4 }}>
          {shipCols.map((id) => {
            const selected = sel !== null && sel.kind !== "base" && sel.axis === id;
            const zoomed = zoomedShip === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setShipZoom(zoomed ? null : id)}
                title={SHIP_LABEL[id].ja}
                style={{
                  ...BORDER_BOX,
                  flex: "1 1 0",
                  minWidth: 0,
                  padding: 2,
                  borderRadius: 6,
                  border: "1px solid " + (zoomed || selected ? "#4453ff" : "#ddd"),
                  background: selected ? "#dfe4ff" : "#fff",
                  cursor: "pointer",
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={shipImgSrc(id)}
                  alt=""
                  onError={(e) => {
                    e.currentTarget.style.visibility = "hidden";
                  }}
                  style={{ display: "block", width: "100%", height: 52, objectFit: "contain" }}
                />
                <div
                  style={{
                    fontSize: 9,
                    fontWeight: selected ? 700 : 400,
                    marginTop: 2,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {SHIP_LABEL[id].ja}
                </div>
              </button>
            );
          })}
        </div>
        {zoomedShip ? (
          <div style={{ marginTop: 4 }}>
            <button
              type="button"
              onClick={() => setShipZoom(null)}
              title="閉じる"
              style={{
                ...BORDER_BOX,
                display: "block",
                width: "100%",
                padding: 0,
                border: "1px solid #ddd",
                borderRadius: 6,
                background: "#fff",
                cursor: "pointer",
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={shipImgSrc(zoomedShip)}
                alt={SHIP_LABEL[zoomedShip].ja}
                style={{ display: "block", width: "100%", borderRadius: 6 }}
              />
            </button>
            <div style={{ display: "flex", gap: 8, fontSize: 10, color: "#666", marginTop: 2 }}>
              <span>{SHIP_LABEL[zoomedShip].ja}（タップで閉じる）</span>
              <a
                href={shipImgSrc(zoomedShip)}
                target="_blank"
                rel="noreferrer"
                style={{ marginLeft: "auto", color: "#2733cc" }}
              >
                原寸で開く
              </a>
            </div>
          </div>
        ) : null}
      </div>
    ) : null;

  // ---- 下部の操作バー -------------------------------------------------

  const selLabel = (() => {
    if (!sel) return null;
    const fname = (id: FactionId) =>
      factions.find((f) => f.id === id)?.labelJa ?? FACTION_SHORT_JA[id] ?? id;
    if (sel.kind === "matrix") {
      const axis = axes.find((a) => a.key === sel.axis)?.ja ?? sel.axis;
      return `${fname(sel.faction)} × ${axis}（全タイル）`;
    }
    if (sel.kind === "base") return `${fname(sel.faction)} の基準値`;
    const axis = axes.find((a) => a.key === sel.axis)?.ja ?? sel.axis;
    return `${fname(sel.faction)} × ${axis}（このタイルだけ）`;
  })();

  const bar = sel ? (
    <div
      style={{
        position: "sticky",
        bottom: 0,
        background: "#f7f8ff",
        borderTop: "1px solid #ccd",
        padding: "6px 8px",
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      <div style={{ fontSize: 11, fontWeight: 700 }}>{selLabel}</div>

      {sel.kind === "cell" &&
      edits.value[cellKey(tableId, lf, sel.tile, sel.axis, sel.faction)] !== undefined ? (
        <div style={{ fontSize: 11, display: "flex", gap: 6, alignItems: "center", color: "#7a3550" }}>
          <span>
            レビュー採用の値 {edits.value[cellKey(tableId, lf, sel.tile, sel.axis, sel.faction)]}
            （倍率より優先。倍率を押すと外れる）
          </span>
          <button
            type="button"
            onClick={() => clearExact(sel.tile, sel.axis, sel.faction)}
            style={{ ...navBtn, fontSize: 11, marginLeft: "auto" }}
          >
            外す
          </button>
        </div>
      ) : null}

      {sel.kind === "base" ? (
        <BaseInput
          value={baseValueOf(meta, edits, lf, sel.tile, sel.faction)}
          edited={edits.base[baseKey(tableId, lf, sel.tile, sel.faction)] !== undefined}
          onChange={(v) => setBase(sel.tile, sel.faction, v)}
        />
      ) : (
        <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
          {MULTIPLIERS.map((m) => {
            // 未指定のときはどのボタンも点けない（「触っていない＝いまの列差のまま」と
            // 「100% を指定した＝基準値に揃える」は別なので、100 を既定にはしない）。
            const cur =
              sel.kind === "matrix"
                ? edits.matrix[matrixKey(tableId, lf, sel.faction, sel.axis)]
                : rawMultiplierOf(edits, tableId, lf, sel.tile, sel.axis, sel.faction);
            return (
              <button
                key={m}
                type="button"
                onClick={() =>
                  sel.kind === "matrix"
                    ? setMatrix(sel.faction, sel.axis, m)
                    : setCell(sel.tile, sel.axis, sel.faction, m)
                }
                style={{
                  flex: "1 1 0",
                  minWidth: 52,
                  padding: "8px 0",
                  fontSize: 13,
                  fontWeight: 700,
                  borderRadius: 6,
                  border: "1px solid " + (cur === m ? "#4453ff" : "#ccc"),
                  background: cur === m ? "#dfe4ff" : "#fff",
                  cursor: "pointer",
                }}
              >
                {m}%
              </button>
            );
          })}
          {sel.kind === "cell" ? (
            <button
              type="button"
              onClick={() => setCell(sel.tile, sel.axis, sel.faction, null)}
              style={{
                flex: "1 1 0",
                minWidth: 52,
                padding: "8px 0",
                fontSize: 11,
                borderRadius: 6,
                border: "1px solid #ccc",
                background: "#fff",
                cursor: "pointer",
              }}
            >
              一括に戻す
            </button>
          ) : null}
        </div>
      )}
    </div>
  ) : null;

  // ---- 画面 -----------------------------------------------------------

  return (
    <div style={{ display: "flex", flexDirection: "column", minHeight: "100dvh", fontSize: 13 }}>
      <div
        style={{
          padding: "6px 8px",
          borderBottom: "1px solid #eee",
          display: "flex",
          gap: 8,
          alignItems: "center",
          flexWrap: "wrap",
        }}
      >
        <Link href="/setup" style={{ fontSize: 12, color: "#2733cc" }}>
          ← Setup
        </Link>
        <strong style={{ fontSize: 13 }}>重み編集</strong>
        <span style={{ fontSize: 11, color: "#666" }}>変更 {diffs.length} セル</span>
        <span
          style={{
            fontSize: 11,
            fontWeight: 700,
            color: reviewedCount === tiles.length ? "#1a7f37" : "#666",
          }}
        >
          確認 {reviewedCount}/{tiles.length}
        </span>
        <button
          type="button"
          onClick={() => setReviewOpen((v) => !v)}
          title="整合性レビューの提案の一覧"
          style={{
            ...navBtn,
            marginLeft: "auto",
            padding: "3px 8px",
            fontSize: 11,
            fontWeight: 700,
            color: "#7a3550",
            borderColor: reviewOpen ? "#b0457a" : "#d8c0cc",
            background: reviewOpen ? "#fff0f5" : "#fff",
          }}
        >
          レビュー {reviewCount.pending > 0 ? `未定${reviewCount.pending}` : "済"}
        </button>
      </div>

      {reviewOpen ? (
        <ReviewList
          items={WEIGHT_REVIEW}
          decisions={reviewDecisions}
          date={WEIGHT_REVIEW_DATE}
          onPick={(item) => {
            const first = item.targetTiles[0];
            if (first) jumpToTile(first, itemVersionForTile(item, first, lf));
            setReviewExpanded(item.id);
          }}
          onDecide={decideReview}
          onJump={jumpToTile}
          onClose={() => setReviewOpen(false)}
        />
      ) : null}

      <div style={{ padding: "6px 8px", display: "flex", gap: 4, flexWrap: "wrap" }}>
        {WEIGHT_TABLES.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => switchTable(t.id)}
            style={{
              padding: "5px 8px",
              fontSize: 12,
              fontWeight: 700,
              borderRadius: 6,
              border: "1px solid " + (t.id === tableId ? "#4453ff" : "#ccc"),
              background: t.id === tableId ? "#eef0ff" : "#fff",
              cursor: "pointer",
            }}
          >
            {t.ja}
            <span
              style={{
                fontSize: 9,
                marginLeft: 3,
                fontWeight: 400,
                color:
                  progress[t.id].done === progress[t.id].total ? "#1a7f37" : "#999",
              }}
            >
              {progress[t.id].done}/{progress[t.id].total}
            </span>
          </button>
        ))}
      </div>

      <div style={{ padding: "0 8px 6px", display: "flex", gap: 8, alignItems: "center" }}>
        <div style={{ display: "flex", gap: 4 }}>
          {[
            { v: false, ja: "通常版" },
            { v: true, ja: "拡張版" },
          ].map((o) => (
            <button
              key={String(o.v)}
              type="button"
              onClick={() => switchLf(o.v)}
              style={{
                padding: "4px 8px",
                fontSize: 11,
                borderRadius: 6,
                border: "1px solid " + (o.v === lf ? "#4453ff" : "#ccc"),
                background: o.v === lf ? "#eef0ff" : "#fff",
                cursor: "pointer",
              }}
            >
              {o.ja}
            </button>
          ))}
        </div>
        {hasAxis ? (
          <div style={{ display: "flex", gap: 4, marginLeft: "auto" }}>
            {[
              { v: "matrix" as Mode, ja: "一括" },
              { v: "tile" as Mode, ja: "タイル" },
            ].map((o) => (
              <button
                key={o.v}
                type="button"
                onClick={() => {
                  setMode(o.v);
                  setSel(null);
                }}
                style={{
                  padding: "4px 10px",
                  fontSize: 11,
                  fontWeight: 700,
                  borderRadius: 6,
                  border: "1px solid " + (o.v === mode ? "#4453ff" : "#ccc"),
                  background: o.v === mode ? "#eef0ff" : "#fff",
                  cursor: "pointer",
                }}
              >
                {o.ja}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {backStack.length > 0 ? (
        <div style={{ padding: "0 8px 6px" }}>
          <button
            type="button"
            onClick={goBack}
            style={{ ...navBtn, fontSize: 11, color: "#2733cc", borderColor: "#b8bdf0" }}
          >
            ← 戻る（
            {(() => {
              const p = backStack[backStack.length - 1];
              const t = weightTableOf(p.tableId).tiles(p.lf)[p.tileIdx];
              return `${weightTableOf(p.tableId).ja} ${p.lf ? "拡張版" : "通常版"}${t ? " " + t.id : ""}`;
            })()}
            ）
          </button>
        </div>
      ) : null}

      {mode === "tile" || !hasAxis ? (
        <div style={{ padding: "0 8px 6px", display: "flex", gap: 4, alignItems: "center" }}>
          <button
            type="button"
            onClick={() => setTileIdx((i) => (i - 1 + tiles.length) % tiles.length)}
            style={navBtn}
          >
            ◀
          </button>
          <select
            value={tile?.id ?? ""}
            onChange={(e) => {
              setTileIdx(tiles.findIndex((t) => t.id === e.target.value));
              setSel(null);
            }}
            style={{ flex: 1, fontSize: 12, padding: "4px 2px", minWidth: 0 }}
          >
            {tiles.map((t) => (
              <option key={t.id} value={t.id}>
                {isReviewed(t.id) ? "✓ " : ""}
                {lf && lfReviewHint(t.id) ? "◆ " : ""}
                {t.group ? `[${t.group}] ` : ""}
                {t.id} {t.ja}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setTileIdx((i) => (i + 1) % tiles.length)}
            style={navBtn}
          >
            ▶
          </button>
          <button
            type="button"
            onClick={() => tile && toggleReviewed(tile.id)}
            title={tile && isReviewed(tile.id) ? "確認済みを外す" : "確認済みにする"}
            style={{
              ...navBtn,
              fontWeight: 700,
              color: tile && isReviewed(tile.id) ? "#fff" : "#bbb",
              background: tile && isReviewed(tile.id) ? "#1a7f37" : "#fff",
              borderColor: tile && isReviewed(tile.id) ? "#1a7f37" : "#ccc",
            }}
          >
            ✓
          </button>
        </div>
      ) : null}

      {(mode === "tile" || !hasAxis) && tile?.effectJa ? (
        <div
          style={{
            margin: "0 8px 6px",
            padding: "5px 7px",
            fontSize: 11,
            lineHeight: 1.45,
            background: "#fbfbf6",
            border: "1px solid #eee",
            borderRadius: 6,
            color: "#444",
          }}
        >
          {tile.effectJa}
        </div>
      ) : null}

      {(mode === "tile" || !hasAxis) && lf && tile && lfReviewHint(tile.id) ? (
        <div
          style={{
            margin: "0 8px 6px",
            padding: "5px 7px",
            fontSize: 11,
            lineHeight: 1.45,
            background: LF_HINT_BG,
            border: "1px solid #e8b8c8",
            borderRadius: 6,
            color: "#7a3550",
          }}
        >
          ◆ {lfReviewHint(tile.id)!.ja}
        </div>
      ) : null}

      {(mode === "tile" || !hasAxis) && tile ? (
        <ReviewCards
          items={reviewItemsHere}
          decisions={reviewDecisions}
          tileId={tile.id}
          lf={lf}
          date={WEIGHT_REVIEW_DATE}
          expanded={reviewExpanded}
          onToggle={(id) => setReviewExpanded((cur) => (cur === id ? null : id))}
          onDecide={decideReview}
          onJump={jumpToTile}
        />
      ) : null}

      {mode === "matrix" && hasAxis ? (
        <div style={{ padding: "0 8px 4px", fontSize: 10, color: "#666" }}>
          種族がその列を登れるか。ここで入れた倍率は{meta.ja}の全タイルに効く。
        </div>
      ) : null}

      {shipStrip}

      <div style={{ padding: "0 6px", flex: 1 }}>
        {!hasAxis ? flatGrid : mode === "matrix" ? matrixGrid : tileGrid}
      </div>

      {lf ? (
        <div style={{ padding: "6px 8px", fontSize: 10, color: "#888" }}>
          {[
            { bg: COPIED_BG, border: "#e0d0b0", ja: "通常版と同じ値（まだ見直していない）" },
            { bg: LF_HINT_BG, border: "#e8b8c8", ja: "同上。かつ拡張で価値が動くはずのタイル" },
          ].map((o) => (
            <div key={o.bg} style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <span
                style={{
                  width: 12,
                  height: 12,
                  background: o.bg,
                  border: "1px solid " + o.border,
                  flex: "0 0 auto",
                }}
              />
              {o.ja}
            </div>
          ))}
        </div>
      ) : null}

      {meta.noteJa ? (
        <div style={{ padding: "6px 8px", fontSize: 10, color: "#888" }}>{meta.noteJa}</div>
      ) : null}

      <div style={{ padding: "6px 8px", display: "flex", gap: 6, alignItems: "center" }}>
        <button
          type="button"
          onClick={() => setShowDiff((v) => !v)}
          style={{ ...navBtn, padding: "6px 10px", fontSize: 12 }}
        >
          {showDiff ? "差分を隠す" : "差分を出す"}
        </button>
        <div style={{ display: "flex", gap: 6, marginLeft: "auto" }}>
          {lf ? (
            <button
              type="button"
              onClick={copyBaseToLf}
              style={{ ...navBtn, padding: "6px 10px", fontSize: 12 }}
            >
              全コピー
            </button>
          ) : null}
          <button
            type="button"
            onClick={clearAll}
            style={{
              ...navBtn,
              padding: "6px 10px",
              fontSize: 12,
              fontWeight: clearArmed ? 700 : 400,
              color: clearArmed ? "#fff" : "#222",
              background: clearArmed ? "#c62828" : "#fff",
              borderColor: clearArmed ? "#c62828" : "#ccc",
            }}
          >
            {clearArmed ? "本当に消す？" : "全消去"}
          </button>
        </div>
      </div>

      {showDiff ? (
        <div style={{ padding: "0 8px 8px" }}>
          <div style={{ display: "flex", gap: 6, marginBottom: 4 }}>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(diffText);
              }}
              style={{ ...navBtn, padding: "6px 10px", fontSize: 12 }}
            >
              コピー
            </button>
            <span style={{ fontSize: 11, color: "#666", alignSelf: "center" }}>
              {diffs.length} 行
            </span>
          </div>
          <textarea
            readOnly
            value={diffText}
            onFocus={(e) => e.currentTarget.select()}
            style={{
              width: "100%",
              height: 160,
              fontSize: 11,
              fontFamily: "ui-monospace, monospace",
              boxSizing: "border-box",
            }}
          />
        </div>
      ) : null}

      {bar}
    </div>
  );
}

const navBtn: React.CSSProperties = {
  padding: "4px 9px",
  fontSize: 13,
  borderRadius: 6,
  border: "1px solid #ccc",
  background: "#fff",
  cursor: "pointer",
};

/** 基準値（VP）の直接入力。倍率と違って刻みが決まらないので数値で持つ。 */
function BaseInput({
  value,
  edited,
  onChange,
}: {
  value: number;
  edited: boolean;
  onChange: (v: number | null) => void;
}) {
  return (
    <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
      {[-3, -1].map((d) => (
        <button key={d} type="button" onClick={() => onChange(Math.max(0, value + d))} style={navBtn}>
          {d}
        </button>
      ))}
      <input
        type="number"
        inputMode="numeric"
        value={value}
        onChange={(e) => {
          const v = Number(e.target.value);
          onChange(Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);
        }}
        style={{ width: 62, fontSize: 14, padding: "5px 4px", textAlign: "center" }}
      />
      {[1, 3].map((d) => (
        <button key={d} type="button" onClick={() => onChange(value + d)} style={navBtn}>
          +{d}
        </button>
      ))}
      {edited ? (
        <button
          type="button"
          onClick={() => onChange(null)}
          style={{ ...navBtn, fontSize: 11, marginLeft: "auto" }}
        >
          戻す
        </button>
      ) : null}
    </div>
  );
}
