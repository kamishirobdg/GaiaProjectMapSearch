// src/lib/mapEvaluate.ts
//
// 保存済みのマップ候補を **いまの評価コード** で評価し直す（2026-10-17。ユーザー報告「Pair の値と Map で開いた値が一致しない」）。
//
// Map の結果バケツに貯まった候補は、検索した時点の評価（evaluation.breakdown）を持っている。評価バージョンが上がる
// （eval_v9 など）と Map タブは盤面を開いたときに新しいコードで評価し直すが、Pair は保存された古い内訳をそのまま読んでいた
// （eval_v4 以前の内訳には種族ごとの値が無く、色の値で代用される）。ここでは候補の条件プロファイルの evalVersion が
// いまと違うときに、その候補の条件（hard / soft）で評価し直す。評価は 1 盤面 0.5ms 前後なので候補 200 件でも 0.1 秒。

import { buildLogicalMapFromPlacement } from "@/gaia/logicalMap/buildLogicalMap";
import { extractForEval } from "@/gaia/eval/extractForEval";
import { evaluateSoft } from "@/gaia/eval/evaluateSoft";
import { EVAL_VERSION, hasFactionBreakdown, type PersistedCandidate, type PersistedProfile } from "@/app/board/persistence";
import { topKOf } from "@/gaia/eval/factionEval";
import { readSharedTopK } from "@/lib/sharedSettings";

/** 条件プロファイルを持たない候補（古い保存）の評価に使う既定（/board の DEFAULT_CONDITIONS と同じ値） */
export const DEFAULT_MAP_HARD = { minSameColorDist: 3, outerSameColorMax: 1, centerMode: "NONE" } as const;
export const DEFAULT_MAP_SOFT = {
  wRimGap: 0.5,
  wScout: 10,
  wScoutCore: 4,
  scoutRadius: 3,
  wScoutByScoutKey: { twilight: 10, eclipse: 10, rebellion: 10, tfmars: 10 },
  wScoutCoreByScoutKey: { twilight: 3, eclipse: 3, rebellion: 3, tfmars: 3 },
  scoutCoreAttributionMode: "all",
  wImbalance: 100,
  imbalanceMetric: "std",
  wFactionPref: 50,
} as const;

/**
 * reevaluated ＝ いまのコードで評価し直した（軽い保存で内訳が無いいまの版の候補も含む）。oldVersion ＝ 条件の評価バージョンがいまと違う
 * （画面の「評価し直した」注記はこちらで出す。見直し P14）。
 */
export type MapEvaluation = { score: number; breakdown: any; reevaluated: boolean; oldVersion?: boolean }; // eslint-disable-line @typescript-eslint/no-explicit-any
export type MapEvalCache = Map<string, MapEvaluation | null>;

/** 盤面をいまのコードで評価する（失敗したら null） */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function evaluatePlacement(templateId: string, placement: any[], hard?: any, soft?: any): MapEvaluation | null {
  try {
    const lm = buildLogicalMapFromPlacement({ templateId, placement });
    const extracted = extractForEval(lm as any, { ...DEFAULT_MAP_HARD, ...(hard ?? {}) } as any);
    // 種族優遇の上位 K（eval_v10）。条件に無ければ（優遇の無い条件か旧形式）共有の上位 K、未設定ならテンプレートの人数＋2
    // （LF 3p と基本版の縮小盤は 3 人、それ以外は 4 人。見直し P13: 縮小盤が 6 になっていた）
    const tplPlayers = templateId.startsWith("3p") || templateId === "base_3p_9" || templateId === "base_3p_8" ? 3 : 4;
    const prefTopK = topKOf(tplPlayers, readSharedTopK());
    // 条件の soft があるときは端の罰点を既定で埋めない。検索キーは 0 のとき wRimGap を省く（互換の鉄則）ので、
    // 埋めると「罰点 0」の条件が 0.5 で評価されていた（見直し M3。Map タブの復元も欠けていれば 0）
    const base = soft ? { ...DEFAULT_MAP_SOFT, wRimGap: 0 } : DEFAULT_MAP_SOFT;
    const r = evaluateSoft(extracted, { ...base, factionPrefTopK: prefTopK, ...(soft ?? {}) } as any);
    return { score: r.score, breakdown: r.breakdown, reevaluated: true };
  } catch {
    return null;
  }
}

/**
 * 候補の評価（score と breakdown）。条件プロファイルの evalVersion がいまと同じで、保存された内訳が種族ごとの値を持って
 * いればそのまま。違う（または v2.2.0 以降の軽い保存で内訳を持たない）ならその条件で評価し直す。評価し直せないときは
 * 保存された評価にフォールバック。
 */
export function evaluationOfCandidate(c: PersistedCandidate, profile: PersistedProfile | undefined, templateId: string, cache: MapEvalCache): MapEvaluation {
  const stored: MapEvaluation = { score: Number(c.score ?? 0), breakdown: c.evaluation?.breakdown ?? null, reevaluated: false };
  if (profile?.evalVersion === EVAL_VERSION && hasFactionBreakdown(c.evaluation)) return stored;
  // 鍵に条件（検索キー）も入れる。同じ盤面でも条件が違えば値が違う（見直し P12）
  const key = `${templateId}|${String(c.placementHash ?? c.id)}|${profile?.searchKey ?? c.searchKey ?? ""}`;
  if (cache.has(key)) return cache.get(key) ?? stored;
  const params = (profile?.params ?? null) as { hard?: unknown; soft?: unknown } | null;
  const raw = templateId ? evaluatePlacement(templateId, c.placement ?? [], params?.hard, params?.soft) : null;
  const ev = raw ? { ...raw, oldVersion: profile?.evalVersion !== EVAL_VERSION } : null;
  cache.set(key, ev);
  return ev ?? stored;
}

/** 配置だけを持つ行（保存した組・連続探索の順位表）の評価。条件は searchKey のプロファイルから（無ければ既定） */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function evaluationOfPlacement(templateId: string, placement: any[], hash: string, profile: PersistedProfile | undefined, cache: MapEvalCache): MapEvaluation | null {
  const key = `${templateId}|${hash}|${profile?.searchKey ?? ""}`;
  if (cache.has(key)) return cache.get(key) ?? null;
  const params = (profile?.params ?? null) as { hard?: unknown; soft?: unknown } | null;
  const raw = templateId ? evaluatePlacement(templateId, placement, params?.hard, params?.soft) : null;
  const ev = raw ? { ...raw, oldVersion: !!profile && profile.evalVersion !== EVAL_VERSION } : null;
  cache.set(key, ev);
  return ev;
}
