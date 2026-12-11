import { describe, expect, it } from "vitest";
import { stableStringify } from "@/app/board/persistence";
import { groupPairRows, mergePairRows, normalizePairConditionKey, savedPairKeyOf, pairMapKey, pairRankKeyOf, pairRowId, primaryOf, unexploredOf, type PairRow } from "./pairRanking";
import { DEFAULT_SETUP_WEIGHTS } from "@/gaia/eval/setupWeights";

function row(mapHash: string, seed: string, score: number, extra: Partial<PairRow> = {}): PairRow {
  const mapKey = pairMapKey("4p_lostFleet", mapHash);
  return { id: pairRowId("rk", mapKey, seed), rankKey: "rk", mapKey, seed, input: { seed, playerCount: 4, mode: "lostFleet" }, score, criterion: "topBalance", players: 4, lf: true, createdAt: 1, round: 1, ...extra };
}

describe("pairRanking（順位表: 主ごとに上位 N 組、主は M 件）", () => {
  it("主（マップ）ごとにまとめ、主の中は基準値の降順、主どうしは最良の降順", () => {
    const g = groupPairRows([row("a", "1", 5), row("b", "1", 9), row("a", "2", 7), row("c", "1", 1)], "mapToSetup");
    expect(g.map((x) => x.primary)).toEqual([pairMapKey("4p_lostFleet", "b"), pairMapKey("4p_lostFleet", "a"), pairMapKey("4p_lostFleet", "c")]);
    expect(g[1].rows.map((r) => r.seed)).toEqual(["2", "1"]);
    expect(primaryOf(row("a", "9", 0), "setupToMap")).toBe("9");
  });

  it("マージは主ごとに上位 perPrimary 組、主を primaries 件まで。同じ組は新しい score、古い createdAt。消す id を返す", () => {
    const existing = [row("a", "1", 10, { createdAt: 5 }), row("a", "2", 8), row("a", "3", 6), row("b", "1", 7), row("c", "1", 2)];
    const fresh = [row("a", "1", 12, { createdAt: 9, round: 2 }), row("d", "1", 9, { createdAt: 9 })];
    const { keep, dropIds } = mergePairRows(existing, fresh, "mapToSetup", 2, 3);
    const keys = keep.map((r) => `${r.mapKey.split("|")[1]}:${r.seed}`);
    expect(keys).toEqual(["a:1", "a:2", "d:1", "b:1"]);
    expect(keep[0].score).toBe(12);
    expect(keep[0].createdAt).toBe(5);
    expect(keep[0].round).toBe(2);
    expect(dropIds.sort()).toEqual([row("a", "3", 0).id, row("c", "1", 0).id].sort());
  });

  it("セットアップ → マップでは主がシード（同じシード × 多数のマップが 1 つの主にまとまる）", () => {
    const { keep } = mergePairRows([], [row("a", "7", 3), row("b", "7", 5), row("c", "7", 4), row("d", "8", 1)], "setupToMap", 2, 10);
    expect(keep.map((r) => `${r.mapKey.split("|")[1]}:${r.seed}`)).toEqual(["b:7", "c:7", "d:8"]);
  });

  it("探索済み: N 件に届いていないマップだけを残りの件数つきで返す。rankKey は向きごとに違う", () => {
    const maps = [{ key: "m1" }, { key: "m2" }, { key: "m3" }];
    expect(unexploredOf(maps, (m) => m.key, { m1: 100000, m2: 40000 }, 100000)).toEqual([
      { map: { key: "m2" }, remaining: 60000 },
      { map: { key: "m3" }, remaining: 100000 },
    ]);
    const base = { players: 4, lf: true, criterion: "topBalance" as const, evalWeights: DEFAULT_SETUP_WEIGHTS };
    expect(pairRankKeyOf({ ...base, dir: "mapToSetup" })).toHaveLength(8);
    expect(pairRankKeyOf({ ...base, dir: "mapToSetup" })).not.toBe(pairRankKeyOf({ ...base, dir: "setupToMap" }));
  });
});

describe("pairRankKeyOf（Map の条件・優遇・K・合算比も鍵に。見直し P9）/ mergePairRows の主ごとの件数（P7）", () => {
  const base = { players: 4, lf: true, criterion: "topBalance" as const, evalWeights: DEFAULT_SETUP_WEIGHTS, dir: "mapToSetup" as const };
  it("既定・空の値は省く（鍵が同じ）", () => {
    const k = pairRankKeyOf(base);
    expect(pairRankKeyOf({ ...base, mapKey: null, factionPref: { terrans: 0 }, topK: null, blend: { map: 1, setup: 1 } })).toBe(k);
  });
  it("Map の条件・優遇・K・合算比が違えば別の鍵", () => {
    const k = pairRankKeyOf({ ...base, mapKey: "a" });
    expect(pairRankKeyOf({ ...base, mapKey: "b" })).not.toBe(k);
    expect(pairRankKeyOf({ ...base, mapKey: "a", factionPref: { terrans: 1 } })).not.toBe(k);
    expect(pairRankKeyOf({ ...base, mapKey: "a", topK: 5 })).not.toBe(k);
    expect(pairRankKeyOf({ ...base, mapKey: "a", blend: { map: 2, setup: 1 } })).not.toBe(k);
  });
  it("主ごとの件数を指定すると 10 を超えて残す", () => {
    const rows: PairRow[] = Array.from({ length: 15 }, (_, i) => row("m", String(i), i));
    expect(mergePairRows([], rows, "mapToSetup").keep).toHaveLength(10);
    expect(mergePairRows([], rows, "mapToSetup", 15).keep).toHaveLength(15);
  });
  it("件数を削るのは今回の行がある主だけ（L を下げて再開しても、ほかのマップの組は残す。再見直し R11）", () => {
    const old: PairRow[] = [...Array.from({ length: 30 }, (_, i) => row("m", String(i), i)), ...Array.from({ length: 30 }, (_, i) => row("n", String(i), i))];
    const { keep, dropIds } = mergePairRows(old, [row("n", "99", 100)], "mapToSetup", 5);
    expect(keep.filter((r) => r.mapKey.endsWith("|m"))).toHaveLength(30);
    expect(keep.filter((r) => r.mapKey.endsWith("|n"))).toHaveLength(5);
    expect(dropIds).toHaveLength(26);
  });
});

describe("normalizePairConditionKey（セットアップ → マップの鍵から setupSource を省く。見直し P8）", () => {
  it("setupToMap だけ setupSource を落とす。冪等、mapToSetup と壊れた鍵はそのまま", () => {
    const a = JSON.stringify({ criterion: "topBalance", lf: true, pairDir: "setupToMap", players: 4, setupSource: "saved" });
    const b = JSON.stringify({ criterion: "topBalance", lf: true, pairDir: "setupToMap", players: 4, setupSource: "random" });
    const n = normalizePairConditionKey(a);
    expect(n).toBe(normalizePairConditionKey(b));
    expect(n).not.toContain("setupSource");
    expect(normalizePairConditionKey(n)).toBe(n);
    const m = JSON.stringify({ pairDir: "mapToSetup", setupSource: "saved" });
    expect(normalizePairConditionKey(m)).toBe(m);
    expect(normalizePairConditionKey("legacy")).toBe("legacy");
  });
});

describe("savedPairKeyOf（保存した組の鍵の人数・拡張は組の中身に揃える。再見直し R9）", () => {
  const key = (o: Record<string, unknown>) => stableStringify(o);
  it("鍵の人数・拡張が行と違えば行の値に、同じならそのまま。setupSource の省略（P8）も掛かる。冪等", () => {
    const k = key({ criterion: "topBalance", lf: false, pairDir: "mapToSetup", players: 4, setupSource: "random" });
    expect(savedPairKeyOf({ conditionKey: k, players: 4, lf: false })).toBe(k);
    const moved = savedPairKeyOf({ conditionKey: k, players: 3, lf: true });
    expect(moved).toBe(key({ criterion: "topBalance", lf: true, pairDir: "mapToSetup", players: 3, setupSource: "random" }));
    expect(savedPairKeyOf({ conditionKey: moved, players: 3, lf: true })).toBe(moved);
    const s2m = key({ criterion: "topBalance", lf: true, pairDir: "setupToMap", players: 4, setupSource: "saved" });
    expect(savedPairKeyOf({ conditionKey: s2m, players: 2, lf: true })).toBe(key({ criterion: "topBalance", lf: true, pairDir: "setupToMap", players: 2 }));
    expect(savedPairKeyOf({ conditionKey: "legacy", players: 3, lf: true })).toBe("legacy");
  });
});
