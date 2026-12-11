// src/gaia/setup/tileRules.test.ts
//
// 全スロット共通のタイル指定（固定/除外/候補）のテスト。
// 「どのシードでも指定が満たされる」「指定が無ければ出力が変わらない」の2点を固定する。

import { describe, expect, it } from "vitest";
import { buildSetupFromSeed, defaultAdvancedTileRules, type BuildSetupInput } from "./buildSetup";
import { RESEARCH_TRACK_IDS } from "./types";
import { countTileRules, sanitizeTileRules, setTileRule, slotConstraint, tileRulesForMode, type TileRules } from "./tileRules";
import { SETUP_CATALOG } from "./data";

const SEEDS = Array.from({ length: 30 }, (_, i) => String(1000 + i * 7));
const STD_IDS = SETUP_CATALOG.standardTech.map((t) => t.id);
const BOOSTER_IDS = SETUP_CATALOG.boosters.map((t) => t.id);

function build(seed: string, tileRules?: TileRules, extra?: Partial<BuildSetupInput>) {
  return buildSetupFromSeed({
    seed,
    playerCount: 4,
    ...(tileRules ? { tileRules } : {}),
    ...extra,
  } as BuildSetupInput);
}

describe("slotConstraint", () => {
  it("指定が無ければ null（呼び出し側は何もしない）", () => {
    expect(slotConstraint(undefined, "std:nav", STD_IDS)).toBeNull();
    expect(slotConstraint({}, "std:nav", STD_IDS)).toBeNull();
  });

  it("固定はそのタイルだけ、候補は候補群、除外はプールから引く", () => {
    expect(slotConstraint({ s: { TS1: "fix" } }, "s", STD_IDS)!.must).toEqual(["TS1"]);
    const cand = slotConstraint({ s: { TS1: "candidate", TS2: "candidate" } }, "s", STD_IDS)!;
    expect([...cand.allowed!].sort()).toEqual(["TS1", "TS2"]);
    const ex = slotConstraint({ s: { TS1: "exclude" } }, "s", STD_IDS)!;
    expect(ex.allowed!.has("TS1")).toBe(false);
    expect(ex.allowed!.size).toBe(STD_IDS.length - 1);
  });
});

describe("指定が無ければ出力は変わらない（互換の鉄則）", () => {
  it("tileRules を空で渡しても省略時と同じ", () => {
    for (const seed of SEEDS.slice(0, 8)) {
      expect(build(seed, {})).toEqual(build(seed));
    }
  });
});

describe("研究トラックの標準技術（位置あり）", () => {
  it("固定したタイルがどのシードでもそのトラックに入る", () => {
    const rules: TileRules = { "std:nav": { TS8: "fix" } };
    for (const seed of SEEDS) {
      expect(build(seed, rules).standardTech.byTrack.nav).toBe("TS8");
    }
  });

  it("除外したタイルはどのシードでもそのトラックに入らない", () => {
    const rules: TileRules = { "std:nav": { TS8: "exclude" } };
    for (const seed of SEEDS) {
      expect(build(seed, rules).standardTech.byTrack.nav).not.toBe("TS8");
    }
  });

  it("候補を指定するとその中から選ばれる", () => {
    const rules: TileRules = { "std:nav": { TS1: "candidate", TS2: "candidate" } };
    for (const seed of SEEDS) {
      expect(["TS1", "TS2"]).toContain(build(seed, rules).standardTech.byTrack.nav);
    }
  });

  it("複数トラックの固定を同時に満たす（互いを壊さない）", () => {
    const rules: TileRules = { "std:nav": { TS8: "fix" }, "std:sci": { TS3: "fix" } };
    for (const seed of SEEDS) {
      const r = build(seed, rules);
      expect(r.standardTech.byTrack.nav).toBe("TS8");
      expect(r.standardTech.byTrack.sci).toBe("TS3");
    }
  });

  it("9枚は重複せず全トラック＋フリー枠を埋める（入替で壊れない）", () => {
    const rules: TileRules = { "std:nav": { TS8: "fix" }, "std:sci": { TS3: "fix" } };
    for (const seed of SEEDS) {
      const r = build(seed, rules);
      const used = [...RESEARCH_TRACK_IDS.map((t) => r.standardTech.byTrack[t]), ...r.standardTech.free];
      expect(new Set(used).size).toBe(9);
    }
  });
});

describe("先に処理する枠が後の枠の固定を奪わない（2026-12-10、組み合わせで解く）", () => {
  const MANY = Array.from({ length: 300 }, (_, i) => `q${i}`);

  it("既定の除外＋上級技術の固定（以前は 1 割前後で外れていた）", () => {
    for (const lf of [false, true]) {
      const pool = [...SETUP_CATALOG.advancedTech, ...(lf ? SETUP_CATALOG.advancedTechLF : [])].map((t) => t.id);
      for (const track of ["sci", "ai"] as const) {
        for (const tile of pool) {
          const rules = setTileRule(defaultAdvancedTileRules(), `adv:${track}`, tile, "fix", { singleFix: true });
          for (const seed of MANY.slice(0, 20)) {
            const r = build(seed, rules, lf ? { mode: "lostFleet" } : {});
            expect(r.advancedTech.byTrack[track]).toBe(tile);
            expect(r.unmetRules).toBeUndefined();
          }
        }
      }
    }
  });

  it("前のトラックの除外が後のトラックの固定を取らない（以前は必ず外れていた）", () => {
    for (const seed of MANY) {
      const r0 = build(seed);
      const X = r0.standardTech.byTrack.terra;
      const Y = r0.standardTech.byTrack.nav;
      const r = build(seed, { "std:terra": { [X]: "exclude" }, "std:nav": { [Y]: "fix" } });
      expect(r.standardTech.byTrack.nav).toBe(Y);
      expect(r.standardTech.byTrack.terra).not.toBe(X);
    }
  });

  it("指定のあるトラックにあるタイルもフリー枠へ固定できる", () => {
    for (const seed of MANY.slice(0, 100)) {
      const r0 = build(seed);
      const T = r0.standardTech.byTrack.terra;
      const other = STD_IDS.find((id) => id !== T)!;
      const r = build(seed, { "std:terra": { [other]: "exclude" }, stdFree: { [T]: "fix" } });
      expect(r.standardTech.free).toContain(T);
      expect(r.standardTech.byTrack.terra).not.toBe(other);
    }
  });

  it("両立しない指定は固定を満たし、満たせない枠を unmetRules に載せる", () => {
    const rules: TileRules = { "adv:ai": { AT03: "candidate" }, "adv:nav": { AT03: "fix" } };
    for (const seed of SEEDS) {
      const r = build(seed, rules);
      expect(r.advancedTech.byTrack.nav).toBe("AT03");
      expect(r.unmetRules).toEqual(["adv:ai"]);
    }
  });

  it("指定が満たせるときは unmetRules を持たない（出力の形は以前と同じ）", () => {
    for (const seed of SEEDS) {
      expect("unmetRules" in build(seed, defaultAdvancedTileRules())).toBe(false);
      expect("unmetRules" in build(seed, { "std:nav": { TS8: "fix" } })).toBe(false);
    }
  });
});

describe("順不同の枠（ブースター・フリー枠）", () => {
  it("ブースターの固定は「必ず場に出ている」", () => {
    const rules: TileRules = { booster: { [BOOSTER_IDS[3]]: "fix" } };
    for (const seed of SEEDS) {
      expect(build(seed, rules).boosters.available).toContain(BOOSTER_IDS[3]);
    }
  });

  it("ブースターの除外は「場に出ない」", () => {
    const rules: TileRules = { booster: { [BOOSTER_IDS[3]]: "exclude" } };
    for (const seed of SEEDS) {
      expect(build(seed, rules).boosters.available).not.toContain(BOOSTER_IDS[3]);
    }
  });

  it("フリー枠の固定は必ずフリー枠に入る", () => {
    const rules: TileRules = { stdFree: { TS5: "fix" } };
    for (const seed of SEEDS) {
      expect(build(seed, rules).standardTech.free).toContain("TS5");
    }
  });

  it("ブースターの枚数は変わらない", () => {
    const rules: TileRules = { booster: { [BOOSTER_IDS[3]]: "fix" } };
    for (const seed of SEEDS) {
      const r = build(seed, rules);
      expect(r.boosters.available.length).toBe(7); // 4人 => players+3
      expect(new Set(r.boosters.available).size).toBe(7);
    }
  });
});

describe("ラウンド得点・最終得点・同盟", () => {
  it("R3 の固定がどのシードでも効く", () => {
    const id = SETUP_CATALOG.roundScoring[2].id;
    const rules: TileRules = { "rs:2": { [id]: "fix" } };
    for (const seed of SEEDS) expect(build(seed, rules).roundScoring[2]).toBe(id);
  });

  it("最終得点1枠目の候補指定が効く", () => {
    const ids = SETUP_CATALOG.finalScoring.slice(0, 2).map((t) => t.id);
    const rules: TileRules = { "fs:0": { [ids[0]]: "candidate", [ids[1]]: "candidate" } };
    for (const seed of SEEDS) expect(ids).toContain(build(seed, rules).finalScoring[0]);
  });

  it("同盟タイルの固定が効く", () => {
    const id = SETUP_CATALOG.federations[4].id;
    const rules: TileRules = { fed: { [id]: "fix" } };
    for (const seed of SEEDS) expect(build(seed, rules).federationLv5).toBe(id);
  });
});

describe("setTileRule", () => {
  it("デフォルトへ戻すとスロットのキーごと消える（キー不変の前提）", () => {
    const a = setTileRule(undefined, "std:nav", "TS8", "fix");
    expect(a).toEqual({ "std:nav": { TS8: "fix" } });
    expect(setTileRule(a, "std:nav", "TS8", null)).toEqual({});
  });

  it("位置スロットでは固定は1枚だけ（singleFix）", () => {
    let r = setTileRule(undefined, "std:nav", "TS1", "fix", { singleFix: true });
    r = setTileRule(r, "std:nav", "TS2", "fix", { singleFix: true });
    expect(r["std:nav"]).toEqual({ TS2: "fix" });
  });

  it("順不同の枠では固定を複数持てる（＝複数「含む」）", () => {
    let r = setTileRule(undefined, "booster", "RB01", "fix");
    r = setTileRule(r, "booster", "RB02", "fix");
    expect(r.booster).toEqual({ RB01: "fix", RB02: "fix" });
  });

  it("元のオブジェクトを壊さない", () => {
    const a: TileRules = { "std:nav": { TS1: "fix" } };
    setTileRule(a, "std:nav", "TS2", "exclude");
    expect(a).toEqual({ "std:nav": { TS1: "fix" } });
  });
});

// 条件サマリ（保存済み条件の1行）に出す件数。既定の除外はどの条件にも同じだけ
// 入っているので、除外だけは「既定との差」でなければ見分けに使えない。
describe("countTileRules", () => {
  const DEF = defaultAdvancedTileRules();

  it("既定そのままはどれも0。未設定は指定なし（既定の除外をすべて外したぶんの差。見直し S6）", () => {
    const n = Object.values(DEF).reduce((s, byTile) => s + Object.keys(byTile).length, 0);
    expect(countTileRules(DEF, DEF)).toEqual({ fix: 0, candidate: 0, exclude: 0 });
    expect(countTileRules(undefined, DEF)).toEqual({ fix: 0, candidate: 0, exclude: n });
    expect(countTileRules({}, DEF)).toEqual({ fix: 0, candidate: 0, exclude: n });
  });

  it("固定と候補は素の件数を数える", () => {
    let r = setTileRule(DEF, "std:nav", "TS8", "fix");
    r = setTileRule(r, "fs:0", "FS01", "candidate");
    r = setTileRule(r, "fs:0", "FS02", "candidate");
    expect(countTileRules(r, DEF)).toEqual({ fix: 1, candidate: 2, exclude: 0 });
  });

  it("除外は既定に足したぶんを数える", () => {
    const added = setTileRule(DEF, "std:nav", "TS8", "exclude");
    expect(countTileRules(added, DEF).exclude).toBe(1);
  });

  it("既定の除外を解除したぶんも1件として数える", () => {
    const slotId = Object.keys(DEF)[0];
    const tileId = Object.keys(DEF[slotId])[0];
    const removed = setTileRule(DEF, slotId, tileId, null);
    expect(countTileRules(removed, DEF).exclude).toBe(1);
  });

  it("既定の除外だけを大量に持っていても0のまま（見分けに使えるように）", () => {
    const n = Object.values(DEF).reduce((s, byTile) => s + Object.keys(byTile).length, 0);
    expect(n).toBeGreaterThan(0); // 既定の除外が実在することの確認
    expect(countTileRules(DEF, DEF).exclude).toBe(0);
  });
});

describe("tileRulesForMode（基本版では LF 専用の指定を外す。見直し S8）", () => {
  const DEF = defaultAdvancedTileRules();
  const lfOnly = new Set([...SETUP_CATALOG.advancedTechLF, ...SETUP_CATALOG.artifacts].map((t) => t.id));
  it("LF はそのまま。基本版は LF 専用の枠・タイルの指定を外し、既定の指定と基本版の指定は残す", () => {
    let r = setTileRule(DEF, "std:nav", "TS8", "fix");
    r = setTileRule(r, "artifacts", SETUP_CATALOG.artifacts[0].id, "fix");
    r = setTileRule(r, "adv:terra", SETUP_CATALOG.advancedTechLF[0].id, "candidate");
    expect(tileRulesForMode(r, true, lfOnly, DEF)).toBe(r);
    const base = tileRulesForMode(r, false, lfOnly, DEF);
    expect(base["std:nav"]).toEqual({ TS8: "fix" });
    expect(base.artifacts).toBeUndefined();
    expect(base["adv:terra"]?.[SETUP_CATALOG.advancedTechLF[0].id]).toBeUndefined();
    // 既定（LF 専用の枠 goldFed:rebellion を含む）は残るので、既定のままの条件は基本版でも既定と同じ
    expect(tileRulesForMode(DEF, false, lfOnly, DEF)).toEqual(DEF);
  });
  it("LF 専用の枠で既定を外しても変えても、基本版は既定のまま（再見直し R3）", () => {
    const [slot, byTile] = Object.entries(DEF).find(([s]) => s.startsWith("goldFed:"))!;
    const tile = Object.keys(byTile)[0];
    expect(tileRulesForMode(setTileRule(DEF, slot, tile, null), false, lfOnly, DEF)).toEqual(DEF);
    expect(tileRulesForMode(setTileRule(DEF, slot, tile, "fix"), false, lfOnly, DEF)).toEqual(DEF);
    // 指定なし（空）は空のまま
    expect(tileRulesForMode({}, false, lfOnly, DEF)).toEqual({});
  });
});

describe("sanitizeTileRules（共有リンク・localStorage の値を整える。再見直し R19）", () => {
  it("形の合わない枠・値を捨て、TileRules でなければ null", () => {
    expect(sanitizeTileRules(null)).toBeNull();
    expect(sanitizeTileRules([1])).toBeNull();
    expect(sanitizeTileRules("x")).toBeNull();
    expect(sanitizeTileRules({ "adv:gaia": null, booster: [1], "std:nav": { TS8: "fix", X: "bogus" }, empty: {} })).toEqual({ "std:nav": { TS8: "fix" } });
    expect(sanitizeTileRules({})).toEqual({});
  });
});
