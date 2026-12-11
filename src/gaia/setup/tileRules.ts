// src/gaia/setup/tileRules.ts
//
// 全スロット共通のタイル指定（2026-07-30 ユーザー確定）。
//
// スロットごとに、そのスロットに入りうるタイルへ4モードのいずれかを付けられる:
//   固定 (fix)       … そのタイルにする（順不同の枠では「必ず含む」）
//   除外 (exclude)   … そのタイルにはしない
//   候補 (candidate) … 候補に指定したタイル群の中から選ぶ
//   デフォルト       … 指定なし（キーに入れない＝互換の鉄則）
//
// 満たし方は「シャッフル済み配列の入れ替え」（シードを引き直して当たりを待つ探索はしない）。
// 2026-12-10 から、同じ配列を共有する枠（研究トラック＋フリー枠など）を **まとめて組み合わせで解く**
// （`solveSlots`）。固定を最優先に、残りの指定は満たせる枠の数が最大になるよう決める。
// それまでの「枠を順に1つずつ入れ替える」方式は、先に処理した枠が後の枠の固定タイルを取って
// 無言で外していた（既定の除外＋上級技術の固定で 1 割前後。設計ノート 1.15）。
// 互いに両立しない指定（同じタイルを2つの枠で固定・候補にする等）だけが満たせずに残り、
// その枠の id を返す（画面で印を付ける）。

export type TileRuleMode = "fix" | "exclude" | "candidate";

/** slotId -> tileId -> モード。デフォルトのタイルはキーごと持たない。 */
export type TileRules = Record<string, Record<string, TileRuleMode>>;

/** そのスロットの制約。must は必ず入れるタイル、allowed は選んでよい集合。 */
export type SlotConstraint = { must: string[]; allowed: Set<string> | null };

/**
 * スロットの指定を「必ず入れるもの」と「選んでよい集合」に畳む。
 * 指定が無い（or 実質無効）なら null を返し、呼び出し側は何もしない。
 */
export function slotConstraint(
  rules: TileRules | undefined,
  slotId: string,
  pool: readonly string[]
): SlotConstraint | null {
  const r = rules?.[slotId];
  if (!r) return null;
  const must: string[] = [];
  const candidates: string[] = [];
  const excluded = new Set<string>();
  for (const [tileId, mode] of Object.entries(r)) {
    if (mode === "fix") must.push(tileId);
    else if (mode === "candidate") candidates.push(tileId);
    else if (mode === "exclude") excluded.add(tileId);
  }
  if (must.length === 0 && candidates.length === 0 && excluded.size === 0) return null;
  const base = candidates.length > 0 ? candidates : [...pool];
  const allowed = new Set(base.filter((t) => !excluded.has(t)));
  // 固定したタイルは候補指定や除外に関わらず入れる（意図が最も強い指定なので）
  for (const t of must) allowed.add(t);
  return { must, allowed };
}

/**
 * 1つの配列を共有する枠の定義。
 *   pos … 位置が意味を持つ枠（研究トラック、ラウンド得点の R 番号など）。arr[idx] がその枠のタイル。
 *   set … 順番が意味を持たない枠（ブースター、標準技術のフリー枠、アーティファクト）。
 *         arr[start .. start+count) が「場に出る」集合で、must を含み allowed の外を含まない。
 */
export type SlotSpec =
  | { kind: "pos"; id: string; idx: number; c: SlotConstraint | null }
  | { kind: "set"; id: string; start: number; count: number; c: SlotConstraint | null };

/**
 * 同じ配列を共有する枠の指定をまとめて満たす（2026-12-10）。満たせなかった枠の id を返す。
 *
 * 各「要求」（位置の枠、または集合の枠の1マス）に、配列のどの位置のタイルを持ってくるかを
 * 増加路法の二部マッチングで決める。要求は **固定を先に** 積むので、後の要求が固定を
 * 押し出すことはない（増加路法は一度マッチした要求を外さない）。持ってくる候補の順は
 * 「自分の位置 → 控え（spareStart 以降）→ その他の位置（昇順）」で、指定を満たしている枠は
 * なるべく動かさない。最後に、持っていかれた位置へ余ったタイルを昇順に戻して置換を完成させる。
 */
export function solveSlots(arr: string[], specs: readonly SlotSpec[], spareStart: number): string[] {
  type Need = { id: string; dest: number; want: Set<string>; fix: boolean };
  const needs: Need[] = [];
  const unmet = new Set<string>();
  const universe = new Set(arr);
  const coversAll = (s: Set<string>) => [...universe].every((t) => s.has(t));

  for (const sp of specs) {
    const c = sp.c;
    if (!c) continue;
    if (sp.kind === "pos") {
      if (sp.idx < 0 || sp.idx >= arr.length) continue;
      const fix = c.must.length > 0;
      const want = fix ? new Set(c.must) : (c.allowed ?? new Set<string>());
      if (!fix && coversAll(want)) continue;
      if (want.size === 0) unmet.add(sp.id);
      else needs.push({ id: sp.id, dest: sp.idx, want, fix });
      continue;
    }
    const end = Math.min(sp.start + sp.count, arr.length);
    const region: number[] = [];
    for (let i = sp.start; i < end; i += 1) region.push(i);
    const taken = new Set<number>();
    const pending: string[] = [];
    for (const t of new Set(c.must)) {
      // 既に区間に入っている固定はその位置のまま（動かさない）
      const at = region.find((i) => !taken.has(i) && arr[i] === t);
      if (at === undefined) pending.push(t);
      else {
        taken.add(at);
        needs.push({ id: sp.id, dest: at, want: new Set([t]), fix: true });
      }
    }
    const mustSet = new Set(c.must);
    for (const t of pending) {
      const at = region.find((i) => !taken.has(i) && !mustSet.has(arr[i])) ?? region.find((i) => !taken.has(i));
      if (at === undefined) {
        unmet.add(sp.id); // 固定の数が枠より多い
        continue;
      }
      taken.add(at);
      needs.push({ id: sp.id, dest: at, want: new Set([t]), fix: true });
    }
    const allowed = c.allowed;
    if (allowed && !coversAll(allowed)) {
      for (const i of region) {
        if (taken.has(i)) continue;
        needs.push({ id: sp.id, dest: i, want: allowed, fix: false });
      }
    }
  }
  if (needs.length === 0) return [...unmet];

  // 固定を先に（同じ優先度の中は位置の昇順で安定に）
  const order = needs.map((_, k) => k).sort((a, b) => Number(needs[b].fix) - Number(needs[a].fix) || needs[a].dest - needs[b].dest);
  const candidates = (n: Need): number[] => {
    const out: number[] = [];
    if (n.want.has(arr[n.dest])) out.push(n.dest);
    for (let j = spareStart; j < arr.length; j += 1) if (j !== n.dest && n.want.has(arr[j])) out.push(j);
    for (let j = 0; j < Math.min(spareStart, arr.length); j += 1) if (j !== n.dest && n.want.has(arr[j])) out.push(j);
    return out;
  };
  const cands = needs.map(candidates);
  const srcOwner = new Map<number, number>(); // 持ってくる位置 -> 要求の番号
  const srcOf = new Map<number, number>(); // 要求の番号 -> 持ってくる位置
  const tryAssign = (k: number, seen: Set<number>): boolean => {
    for (const j of cands[k]) {
      if (seen.has(j)) continue;
      seen.add(j);
      const owner = srcOwner.get(j);
      if (owner === undefined || tryAssign(owner, seen)) {
        srcOwner.set(j, k);
        srcOf.set(k, j);
        return true;
      }
    }
    return false;
  };
  for (const k of order) if (!tryAssign(k, new Set())) unmet.add(needs[k].id);

  // 反映は「要求の位置の昇順に、持ってくるタイルと入れ替える」（以前の順次入れ替えと同じ形なので、
  // 以前から満たせていた指定の出目がなるべく変わらない）。先に置いたタイルは後の入れ替えで動かない
  // （各要求の持ってくるタイルは別々なので、置き済みの位置が交換相手になることはない）。
  const where = arr.map((_, i) => i); // 元の位置 -> いまの位置
  const at = arr.map((_, i) => i); // いまの位置 -> 元の位置
  const done = [...srcOf.entries()].sort((a, b) => needs[a[0]].dest - needs[b[0]].dest);
  for (const [k, j] of done) {
    const d = needs[k].dest;
    const p = where[j];
    if (p === d) continue;
    [arr[d], arr[p]] = [arr[p], arr[d]];
    const od = at[d];
    at[d] = j;
    at[p] = od;
    where[j] = d;
    where[od] = p;
  }
  return [...unmet];
}

/** そのスロットに指定が1つでも入っているか（UI の鍵マーク用）。 */
/**
 * 外から来た値（共有リンク・localStorage）を TileRules に整える。モードだけ検証し、形の合わない枠・値は捨てる
 * （id は将来増えるのでホワイトリストにしない。知らない id は生成側で「プールに無い」として据え置かれるだけ）。
 * 形が TileRules でなければ null（再見直し R19。枠の値が null だと描画中に例外で落ちていた）。
 */
export function sanitizeTileRules(raw: unknown): TileRules | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: TileRules = {};
  for (const [slotId, slot] of Object.entries(raw as Record<string, unknown>)) {
    if (!slot || typeof slot !== "object" || Array.isArray(slot)) continue;
    const picked: Record<string, TileRuleMode> = {};
    for (const [tileId, mode] of Object.entries(slot as Record<string, unknown>)) {
      if (mode === "fix" || mode === "exclude" || mode === "candidate") picked[tileId] = mode;
    }
    if (Object.keys(picked).length > 0) out[slotId] = picked;
  }
  return out;
}

export function hasRule(rules: TileRules | undefined, slotId: string): boolean {
  const r = rules?.[slotId];
  return !!r && Object.keys(r).length > 0;
}

/**
 * 条件サマリに出す件数（2026-08-02）。
 *
 * 固定・候補はそのまま数える。**除外だけは既定（`defaultAdvancedTileRules()`）との差**
 * を数える —— 既定の除外はどの条件にも同じだけ入っているので、素の件数を出しても
 * 条件の見分けに使えないため。既定に無い除外を足したぶんも、既定の除外を解除した
 * ぶんも「1件の違い」として数える。
 *
 * 既定値を引数で受けるのは、この module が buildSetup.ts へ依存しないようにするため
 * （buildSetup 側がこの module を読んでいるので、import すると循環する）。
 * 指定が空の条件は保存時に tileRules を省く（buildInput）ので、呼び出し側は undefined を {}（指定なし）として渡す
 * （以前は「既定」とみなして差 0 にしており、既定の除外を外した条件が「既定」と表示されていた。見直し S6）。
 */
export function countTileRules(
  rules: TileRules | undefined,
  defaults: TileRules
): { fix: number; candidate: number; exclude: number } {
  const tr = rules ?? {};
  let fix = 0;
  let candidate = 0;
  let exclude = 0;
  for (const [slotId, byTile] of Object.entries(tr)) {
    for (const [tileId, mode] of Object.entries(byTile)) {
      if (mode === "fix") fix += 1;
      else if (mode === "candidate") candidate += 1;
      else if (defaults[slotId]?.[tileId] !== "exclude") exclude += 1;
    }
  }
  for (const [slotId, byTile] of Object.entries(defaults)) {
    for (const tileId of Object.keys(byTile)) {
      if (tr[slotId]?.[tileId] !== "exclude") exclude += 1;
    }
  }
  return { fix, candidate, exclude };
}

/** LF 専用の枠（基本版のセットアップには無い） */
export function isLfOnlySlot(slotId: string): boolean {
  return slotId === "advExt" || slotId === "artifacts" || slotId.startsWith("goldFed:") || slotId.startsWith("shipTech:");
}

/**
 * 基本版の生成・検索キーに使う指定（見直し S8）。LF 専用の枠・LF 専用のタイルは画面の指定を見ず、既定の指定
 * （defaults）をそのまま入れる（LF で既定を外したり変えたりしても、基本版のキーは既定のまま。再見直し R3）。
 * それ以外は画面の指定。指定が空（指定なし）なら空のまま（指定なしの条件のキーを変えないため）。LF ならそのまま。
 * 画面の指定（state）は消さないので、LF に戻せば元どおり効く。
 */
export function tileRulesForMode(rules: TileRules, lf: boolean, lfOnlyTiles: ReadonlySet<string>, defaults: TileRules): TileRules {
  if (lf) return rules;
  if (Object.keys(rules).length === 0) return rules;
  const isLfEntry = (slotId: string, tileId: string) => isLfOnlySlot(slotId) || lfOnlyTiles.has(tileId);
  const out: TileRules = {};
  for (const [slotId, byTile] of Object.entries(rules)) {
    for (const [tileId, mode] of Object.entries(byTile ?? {})) {
      if (!isLfEntry(slotId, tileId)) (out[slotId] ??= {})[tileId] = mode;
    }
  }
  for (const [slotId, byTile] of Object.entries(defaults)) {
    for (const [tileId, mode] of Object.entries(byTile ?? {})) {
      if (isLfEntry(slotId, tileId)) (out[slotId] ??= {})[tileId] = mode;
    }
  }
  return out;
}

/**
 * 1タイルのモードを設定して新しい TileRules を返す（不変更新）。
 * mode=null でデフォルトへ戻す。空になったスロットはキーごと消す
 * （無効時フィールド省略＝指定が無い状態のキーを変えないため）。
 */
export function setTileRule(
  rules: TileRules | undefined,
  slotId: string,
  tileId: string,
  mode: TileRuleMode | null,
  opts?: { singleFix?: boolean }
): TileRules {
  const next: TileRules = {};
  for (const [k, v] of Object.entries(rules ?? {})) next[k] = { ...v };
  const slot = { ...(next[slotId] ?? {}) };
  if (mode === null) delete slot[tileId];
  else {
    // 位置スロットは固定を1枚だけにする（順不同の枠は複数固定＝複数「含む」を許す）
    if (mode === "fix" && opts?.singleFix) {
      for (const [t, m] of Object.entries(slot)) if (m === "fix" && t !== tileId) delete slot[t];
    }
    slot[tileId] = mode;
  }
  if (Object.keys(slot).length === 0) delete next[slotId];
  else next[slotId] = slot;
  return next;
}
