// src/gaia/setup/buildSetup.ts
//
// Deterministic seed -> setup roll, mirroring the map side's philosophy:
// the same seed always yields the same setup, so results are snapshot-testable
// and shareable. Evaluation is out of scope here.
//
// Randomization rules (Gaia Project base):
//   - standard tech: shuffle the 9 types; first 6 go one-per-track, next 3 free.
//   - advanced tech: shuffle the 15 tiles; first 6 go one-per-track (rest unseen).
//   - boosters: shuffle the 10; first (players + 3) are available, rest unused.
//   - round scoring: shuffle the physical 10-tile pool (9 entries, the
//     academy/PI tile twice via `copies`); first 6 become rounds 1..6 in
//     order, so the x2 tile can score in up to two rounds.
//   - final scoring: shuffle the 6 tiles; first 2 are used.
//   - federation Lv5: 1 random tile goes to Terraforming research level 5.
//     All 6 types have 3 copies, so drawing a tile uniformly = drawing a type
//     uniformly; the catalog's type list is shuffled directly.
//
// Lost Fleet mode (docs/setup-lostfleet-spec.md):
//   - mixed pools grow (boosters 14, physical scoring 13, final scoring 9,
//     advanced 21). The SAME stream names shuffle the larger id lists, and the
//     7th advanced draw goes to the scoring-board extension.
//   - LF-only elements use NEW streams (shipTech / artifacts / goldFederations
//     / econTileFace / extensionFace), so base-mode output stays byte-identical
//     to the pre-expansion behavior.
//   - at 2 players Rebellion is boxed: 3 ships, 2 ship-tech spaces, 3 gold
//     federations.
//
// Each component draws from an independent RNG stream derived from the seed, so
// adding/removing one component's logic never shifts another's output.

import { mulberry32, hashSeed, shuffleSeeded } from "../board/rng";
import {
  PLANET_COLOR_KEYS,
  RESEARCH_TRACK_IDS,
  SHIP_IDS,
  TECH_SHIP_IDS,
  type ResearchTrackId,
  type SetupMode,
  type SetupResult,
  type ShipId,
} from "./types";
import { SETUP_CATALOG } from "./data";
import {
  slotConstraint,
  solveSlots,
  type SlotSpec,
  type TileRules,
} from "./tileRules";

export type BuildSetupInput = {
  seed: string;
  /** base: 1..4 / lostFleet: 2..4; controls boosters, artifacts, ships. */
  playerCount?: number;
  /** Omitted = "base". Base-mode output is unchanged by the expansion. */
  mode?: SetupMode;
  /**
   * Lost Fleet only: scoring-board extension face. Omitted = player-count
   * default (2p = "vp25", 3/4p = "shuttle"); "random" rolls it (allowed from
   * the second game on); a face value pins it.
   */
  extensionFaceMode?: "random" | "vp25" | "shuttle";
  /** Lost Fleet only: pin the econ adjustment tile face. Omitted = random. */
  econFaceMode?: "A" | "B";
  /**
   * 全スロット共通のタイル指定（固定/除外/候補）。2026-07-30。
   * slotId は SETUP_SLOTS のもの。空のときはフィールドごと省略する
   * （互換の鉄則: 指定が無い状態のキーは従来と同じ）。
   */
  tileRules?: TileRules;
};

/**
 * 上級技術の既定の除外（2026-07-30 ユーザー確定）。
 * これまで「上級技術の回避/強制」プルダウンでその都度指定していた
 * キュレーション済みの組み合わせを、タイル指定の**既定値**として持つ。
 * AVOID_RULES から生成するので、プリセットを足せば既定にも自動で入る。
 */
export function defaultAdvancedTileRules(): TileRules {
  const out: TileRules = {};
  for (const rule of AVOID_RULES) {
    const slotId = `adv:${rule.track}`;
    const slot = out[slotId] ?? (out[slotId] = {});
    for (const tileId of rule.tileIds) slot[tileId] = "exclude";
  }
  // リベリオンの金枠同盟に「任意の技術タイル1枚」を置かない（2026-07-30 ユーザー確定。
  // 専用プルダウンで指定していたものを既定の除外へ移した）。
  out["goldFed:rebellion"] = { [REBELLION_GOLD_TECH_FED]: "exclude" };
  return out;
}

/** リベリオンの金枠同盟ルールの対象タイル（データカタログの id）。 */
export const REBELLION_GOLD_TECH_FED = "FEDG2"; // 金枠同盟：任意の技術タイル1枚

/**
 * Preset placement-avoidance rules for advanced tech tiles (user-curated,
 * 2026-07-24). A violating track gets ONLY ITS OWN tile re-drawn: it is
 * swapped with the first legal spare of the same shuffle, so every other
 * track's draw — and, with no rules active, the entire roll — is unchanged.
 */
export type AvoidRule = {
  id: string;
  track: ResearchTrackId;
  tileIds: string[];
  label: string;
  labelEn: string;
  /** 三択プルダウン用の短い対象名（「〜を置かない」を含まない中立表現） */
  shortLabel: string;
  shortLabelEn: string;
};

export const AVOID_RULES: AvoidRule[] = [
  {
    id: "gaia-no-gaiaVp",
    track: "gaia",
    tileIds: ["AT08"],
    label: "ガイア計画に「取得時：ガイア惑星×2VP」を置かない",
    labelEn: "Keep \"2 VP per Gaia planet\" off the Gaia Project track",
    shortLabel: "ガイア惑星×2VP",
    shortLabelEn: "2 VP per Gaia planet",
  },
  {
    // 2026-07-23: AT12（取得時：同盟タイル×5VP）をセットに追加（要望）。
    // 既存キー互換のため id は据え置き。回避は両タイルを対象にする。
    id: "terra-no-fedPass",
    track: "terra",
    tileIds: ["AT01", "AT12"],
    label: "惑星改造に「パス時：同盟タイル×3VP」「取得時：同盟タイル×5VP」を置かない",
    labelEn: "Keep the federation VP tiles (pass x3 / immediate x5) off the Terraforming track",
    shortLabel: "同盟VPタイル",
    shortLabelEn: "Federation VP tiles",
  },
  {
    id: "eco-no-resourceAction",
    track: "eco",
    tileIds: ["AT03", "AT07", "AT13"],
    label: "経済に資源獲得アクション（QIC1+クレ5／鉱石3／知識3）を置かない",
    labelEn: "Keep resource-action tiles (1 QIC+5c / 3 ore / 3 knowledge) off the Economy track",
    shortLabel: "資源獲得アクション",
    shortLabelEn: "Resource-action tiles",
  },
];

/** Derive an independent RNG stream for a named component of one seed. */
function streamFor(seed: string, stream: string) {
  return mulberry32(hashSeed(`${seed}::${stream}`));
}

function idsOf(tiles: { id: string }[]): string[] {
  return tiles.map((t) => t.id);
}

/** Expand tile types into the physical pool (one entry per copy). */
function physicalPoolOf(tiles: { id: string; copies?: number }[]): string[] {
  const out: string[] = [];
  for (const t of tiles) {
    const n = Math.max(1, Math.floor(t.copies ?? 1));
    for (let i = 0; i < n; i++) out.push(t.id);
  }
  return out;
}

function assignByTrack(ids: string[]): Record<ResearchTrackId, string> {
  const out = {} as Record<ResearchTrackId, string>;
  RESEARCH_TRACK_IDS.forEach((track, i) => {
    out[track] = ids[i];
  });
  return out;
}

export function buildSetupFromSeed(input: BuildSetupInput): SetupResult {
  const seed = String(input.seed ?? "").trim() || "default";
  const lf = input.mode === "lostFleet";
  const playerCount = clampPlayers(input.playerCount, lf);

  // 1) Standard tech: 6 under tracks + 3 free. (LF's new types are NOT mixed.)
  const rules = input.tileRules;
  const stdPool = idsOf(SETUP_CATALOG.standardTech);
  const std = shuffleSeeded(stdPool, streamFor(seed, "standardTech"));
  // 指定を満たせなかった枠（両立しない指定のときだけ。画面で印を付ける）
  const unmet: string[] = [];
  const solve = (arr: string[], specs: SlotSpec[], spareStart: number) => {
    if (!rules) return;
    unmet.push(...solveSlots(arr, specs, spareStart));
  };
  // 研究トラックの標準技術（位置あり）とフリー枠（順不同）は同じ9枚を分け合うので、まとめて解く。
  solve(
    std,
    [
      ...RESEARCH_TRACK_IDS.map((track, i): SlotSpec => ({ kind: "pos", id: `std:${track}`, idx: i, c: slotConstraint(rules, `std:${track}`, stdPool) })),
      { kind: "set", id: "stdFree", start: RESEARCH_TRACK_IDS.length, count: 3, c: slotConstraint(rules, "stdFree", stdPool) },
    ],
    std.length
  );
  const stdByTrack = assignByTrack(std.slice(0, RESEARCH_TRACK_IDS.length));
  const stdFree = std.slice(RESEARCH_TRACK_IDS.length, RESEARCH_TRACK_IDS.length + 3);

  // 2) Advanced tech: draw 6 of 15 (LF: 6 of 21 + a 7th for the extension).
  const advPool = lf
    ? [...idsOf(SETUP_CATALOG.advancedTech), ...idsOf(SETUP_CATALOG.advancedTechLF)]
    : idsOf(SETUP_CATALOG.advancedTech);
  const adv = shuffleSeeded(advPool, streamFor(seed, "advancedTech"));
  solve(
    adv,
    [
      ...RESEARCH_TRACK_IDS.map((track, i): SlotSpec => ({ kind: "pos", id: `adv:${track}`, idx: i, c: slotConstraint(rules, `adv:${track}`, advPool) })),
      ...(lf ? [{ kind: "pos", id: "advExt", idx: RESEARCH_TRACK_IDS.length, c: slotConstraint(rules, "advExt", advPool) } as SlotSpec] : []),
    ],
    RESEARCH_TRACK_IDS.length + (lf ? 1 : 0)
  );
  const advByTrack = assignByTrack(adv.slice(0, RESEARCH_TRACK_IDS.length));
  const advExtension = adv[RESEARCH_TRACK_IDS.length]; // used only in LF mode

  // 3) Boosters: (players + 3) available. (LF: pool of 14.)
  const boosterPool = lf
    ? [...idsOf(SETUP_CATALOG.boosters), ...idsOf(SETUP_CATALOG.boostersLF)]
    : idsOf(SETUP_CATALOG.boosters);
  const boosters = shuffleSeeded(boosterPool, streamFor(seed, "boosters"));
  const availableCount = Math.min(playerCount + 3, boosters.length);
  solve(boosters, [{ kind: "set", id: "booster", start: 0, count: availableCount, c: slotConstraint(rules, "booster", boosterPool) }], availableCount);
  const available = boosters.slice(0, availableCount);
  const unused = boosters.slice(availableCount);

  // 4) Round scoring: draw 6 from the physical pool (10, LF: 13).
  const scoringTiles = lf
    ? [...SETUP_CATALOG.roundScoring, ...SETUP_CATALOG.roundScoringLF]
    : SETUP_CATALOG.roundScoring;
  const scoringPool = shuffleSeeded(physicalPoolOf(scoringTiles), streamFor(seed, "roundScoring"));
  {
    const pool = physicalPoolOf(scoringTiles);
    solve(
      scoringPool,
      [0, 1, 2, 3, 4, 5].map((i): SlotSpec => ({ kind: "pos", id: `rs:${i}`, idx: i, c: slotConstraint(rules, `rs:${i}`, pool) })),
      6
    );
  }
  const roundScoring = scoringPool.slice(0, 6);

  // 5) Final scoring: draw 2 (of 6, LF: of 9).
  const finalPool = lf
    ? [...idsOf(SETUP_CATALOG.finalScoring), ...idsOf(SETUP_CATALOG.finalScoringLF)]
    : idsOf(SETUP_CATALOG.finalScoring);
  const finals = shuffleSeeded(finalPool, streamFor(seed, "finalScoring"));
  solve(
    finals,
    [0, 1].map((i): SlotSpec => ({ kind: "pos", id: `fs:${i}`, idx: i, c: slotConstraint(rules, `fs:${i}`, finalPool) })),
    2
  );
  const finalScoring = finals.slice(0, 2);

  // 6) Federation for Terraforming research level 5: draw 1 of 6 types.
  const fedPool = idsOf(SETUP_CATALOG.federations);
  const feds = shuffleSeeded(fedPool, streamFor(seed, "federationLv5"));
  solve(feds, [{ kind: "pos", id: "fed", idx: 0, c: slotConstraint(rules, "fed", fedPool) }], 1);
  const federationLv5 = feds[0];

  // 7) Muaked/Tinkerroid planet-transform: shuffle the 7 base colors into the
  //    board's 7 spaces. Independent stream + faction-agnostic, so it never
  //    shifts another draw and is present in both base and LF modes.
  const planetSatellites = shuffleSeeded(PLANET_COLOR_KEYS, streamFor(seed, "planetSatellites"));

  const base: SetupResult = {
    seed,
    playerCount,
    standardTech: { byTrack: stdByTrack, free: stdFree },
    advancedTech: { byTrack: advByTrack, ...(lf ? { extension: advExtension } : {}) },
    boosters: { available, unused },
    roundScoring,
    finalScoring,
    federationLv5,
    planetSatellites,
  };

  // 満たせなかった枠は、あるときだけ載せる（無いときの出力はバイト不変）
  const withUnmet = (r: SetupResult): SetupResult => (unmet.length > 0 ? { ...r, unmetRules: [...new Set(unmet)] } : r);
  if (!lf) return withUnmet(base);

  // --- Lost Fleet only draws (independent streams) --------------------------

  // Ships in play; Rebellion is boxed at 2 players.
  const ships: ShipId[] = SHIP_IDS.filter((s) => !(playerCount === 2 && s === "rebellion"));
  const techShips = TECH_SHIP_IDS.filter((s) => ships.includes(s));

  // New standard tech types onto the ship tech spaces (leftover boxed at 2p).
  const shipTechPool = idsOf(SETUP_CATALOG.standardTechLF);
  const shipTechDraw = shuffleSeeded(shipTechPool, streamFor(seed, "shipTech"));
  solve(
    shipTechDraw,
    techShips.map((ship, i): SlotSpec => ({ kind: "pos", id: `shipTech:${ship}`, idx: i, c: slotConstraint(rules, `shipTech:${ship}`, shipTechPool) })),
    techShips.length
  );
  const shipTech: Partial<Record<ShipId, string>> = {};
  techShips.forEach((ship, i) => {
    shipTech[ship] = shipTechDraw[i];
  });

  // playerCount artifacts onto Twilight.
  const artifactPool = idsOf(SETUP_CATALOG.artifacts);
  const artifactsDraw = shuffleSeeded(artifactPool, streamFor(seed, "artifacts"));
  solve(artifactsDraw, [{ kind: "set", id: "artifacts", start: 0, count: playerCount, c: slotConstraint(rules, "artifacts", artifactPool) }], playerCount);
  const artifacts = artifactsDraw.slice(0, playerCount);

  // One gold federation tile per ship in play.
  const goldPool = idsOf(SETUP_CATALOG.federationsGold);
  const goldDraw = shuffleSeeded(goldPool, streamFor(seed, "goldFederations"));
  solve(
    goldDraw,
    ships.map((ship, i): SlotSpec => ({ kind: "pos", id: `goldFed:${ship}`, idx: i, c: slotConstraint(rules, `goldFed:${ship}`, goldPool) })),
    ships.length
  );
  const goldFederations: Partial<Record<ShipId, string>> = {};
  ships.forEach((ship, i) => {
    goldFederations[ship] = goldDraw[i];
  });

  // Face of the economy-research adjustment tile: random unless pinned.
  const econTileFace =
    input.econFaceMode ?? shuffleSeeded(["A", "B"] as const, streamFor(seed, "econTileFace"))[0];

  // Scoring-board extension face: player-count default, random, or pinned.
  const extensionFace =
    input.extensionFaceMode === "vp25" || input.extensionFaceMode === "shuttle"
      ? input.extensionFaceMode
      : input.extensionFaceMode === "random"
        ? shuffleSeeded(["vp25", "shuttle"] as const, streamFor(seed, "extensionFace"))[0]
        : playerCount === 2
          ? ("vp25" as const)
          : ("shuttle" as const);

  return withUnmet({
    ...base,
    mode: "lostFleet",
    ships,
    shipTech,
    artifacts,
    goldFederations,
    econTileFace,
    extensionFace,
  });
}

function clampPlayers(n: number | undefined, lf: boolean): number {
  const v = Math.floor(Number(n));
  const min = lf ? 2 : 1;
  if (!Number.isFinite(v)) return 4;
  return Math.max(min, Math.min(4, v));
}
