// PM版 三連複 (ワイドの絡み pair-min) — 表示切替用の代替プラン
// 2026-12-11 ユーザー指示「PMで予測を立てた分と切り替えできるようにする」
// 測定: theory-set/keirin-wide-fuku-20261211/report.md (凍結2,260R)
//   PM鉄板 H1 41.8%/75.2% H2 41.5%/67.2% / PMバランス 59.8%/67.0%・61.5%/65.8%
//   PM勝負 71.9%/66.7%・73.4%/67.9% (現行勝負 69.1%/64.7%・69.4%/65.8%)
// 定義 (測定と完全一致):
//   selKey = tokuten + 脚質pt(逃5・両3・追1)×0.5
//   PL強さ = exp(0.72 × z(selKey))、zはレース内標準化 (母標準偏差)
//   pairProb(a,b) = 残り全選手cについて6順列のPL確率の和 (= a,b両方が3着内に入る確率)
//   pairMin(組) = 組の3組ペアのpairProbの最小値 (絡みの弱い所)
//   組をpairMin降順に並べる (同点は車番昇順の組み合わせ生成順で安定ソート)
//   鉄板PM = 穴入り組上位2組 + 補充で4点 / バランスPM = 穴入り2組 + 補充で8点
//   勝負PM = 穴入り上位3組 + 補充で12点 (穴 = 三連複側の穴 prediction.ana.num)
// plansPM は表示専用の追加フィールド。既存 plans / plansTan / 厳選導出 /
// 推奨の入力には一切使わない。
const PM_STYLE_PT = { '逃': 5, '両': 3, '追': 1 };
const PM_BETA = 0.72;

// マーカー補正 (2026-12-11 ユーザー採用「上がるものを取り入れる」、
// 2026-12-12 朝生成から plansPM のバランス/勝負だけに適用):
// PL強さの z に 0.35×scale×マーカー点を加える。得点中心のPLが系統的に
// 過小評価する型 (番手×決まり手先行など) の校正。測定
// (theory-set/keirin-pmcorr-20261211、凍結2,260R、scale0.6):
//   バランス 61.77/69.14・62.30/66.13、勝負 72.92/67.47・74.42/68.49
//   (現行三連複比で前後半とも両方上)。鉄板は補正で後半回収が素PM
//   (67.23) を下回る形しか作れなかったため、鉄板は素PMのまま
//   (入れ子破れ207/2,260件)。PM単に連動させると単後半回収が
//   −11.5pt 落ちるため、補正は plansPM だけに切り離す
//   (buildTanPM は素の強さのまま)。
export const PM_CORR_SCALE = 0.6;
function markerScores(riders, lineup) {
  const by = new Map((riders || []).map((r) => [r.num, r]));
  const pos = new Map(), leader = new Map(), linelen = new Map();
  for (const L of lineup || []) {
    const LL = (L || []).filter((n) => by.has(n));
    LL.forEach((n, i) => { pos.set(n, i); leader.set(n, LL[0]); linelen.set(n, LL.length); });
  }
  const mk = new Map();
  for (const r of riders || []) {
    const n = r.num;
    const mkr = r.makuri || 0;
    let score = 0;
    if (pos.get(n) === 1) {
      const ld = by.get(leader.get(n));
      const atk = (ld.nige || 0) + (ld.makuri || 0);
      if (atk >= 4) score = 3;
      else if (atk >= 2) score = 1.5;
    }
    if (pos.get(n) === 0 && linelen.get(n) === 1 && mkr >= 2) score = Math.max(score, 2.5);
    if (pos.get(n) === 0 && mkr >= 3) score = Math.max(score, 2.0);
    if ((pos.get(n) ?? 0) >= 2 && (r.sashi || 0) >= 2) score = Math.max(score, 1.0);
    mk.set(n, score);
  }
  return mk;
}

function pmContext(riders, corr = null) {
  const scored = (riders || []).filter((r) => r && typeof r.num === 'number' && typeof r.tokuten === 'number');
  if (scored.length < 3) return null;
  const selKey = (r) => r.tokuten + (PM_STYLE_PT[r.style] ?? 0) * 0.5;
  const keys = scored.map(selKey);
  const mean = keys.reduce((a, x) => a + x, 0) / keys.length;
  const sd = Math.sqrt(keys.reduce((a, x) => a + (x - mean) ** 2, 0) / keys.length) || 1;
  const mk = corr && corr.scale > 0 ? markerScores(scored, corr.lineup) : null;
  // 中盤ブースト (2026-12-12 ユーザー採用「上がるように」→同日
  // 「今日のからお願い」で2026-12-12分から plansPM のバランスだけに適用):
  // 展開シミュレーション中盤隊列の
  // 前4車の z に +0.3。測定 (theory-set/keirin-sim-front4-20261211、
  // シミュ可能2,105R): バランス 62.6/72.3・61.6/63.6 → 63.8/73.6・62.8/65.7
  // (両半分両方上)。勝負は前半回収低下、PM単も回収低下のため対象外。
  const midSet = corr && corr.midBoost > 0 && corr.midSet ? corr.midSet : null;
  // 補正なしの演算順序は従来実装と完全一致させる (PM単の出力を変えないため)
  const ex = scored.map((r) => {
    if (!mk && !midSet) return Math.exp(PM_BETA * (selKey(r) - mean) / sd);
    const z = (selKey(r) - mean) / sd;
    if (!midSet) return Math.exp(PM_BETA * (z + 0.35 * corr.scale * (mk.get(r.num) || 0)));
    const add = (mk ? 0.35 * corr.scale * (mk.get(r.num) || 0) : 0)
      + (midSet.has(r.num) ? corr.midBoost : 0);
    return Math.exp(PM_BETA * (z + add));
  });
  const tot = ex.reduce((a, x) => a + x, 0);
  const prob = new Map(scored.map((r, i) => [r.num, ex[i] / tot]));
  const p3 = (a, b, c) => {
    const pa = prob.get(a), pb = prob.get(b), pc = prob.get(c);
    if (pa == null || pb == null || pc == null) return null;
    return pa * (pb / (1 - pa)) * (pc / (1 - pa - pb));
  };
  return { scored, p3, prob };
}

// 組確率 pairProb(a,b) = a,b 両方が3着内に入るPL確率。生成順は車番昇順の
// i<j 順 (安定ソートで同点時の順序が測定と一致する)。
function pmPairProb(ctx) {
  const { scored, p3 } = ctx;
  const nums = scored.map((r) => r.num).sort((a, b) => a - b);
  const pairProb = new Map();
  for (let i = 0; i < nums.length; i++) {
    for (let j = i + 1; j < nums.length; j++) {
      const a = nums[i], b = nums[j];
      let s = 0;
      for (const c of nums) {
        if (c === a || c === b) continue;
        s += p3(a, b, c) + p3(a, c, b) + p3(b, a, c) + p3(b, c, a) + p3(c, a, b) + p3(c, b, a);
      }
      pairProb.set(a + '-' + b, s);
    }
  }
  return { nums, pairProb };
}

function pmRankedSets(ctx) {
  const { nums, pairProb } = pmPairProb(ctx);
  const pairMin = (s) => Math.min(
    pairProb.get(s[0] + '-' + s[1]),
    pairProb.get(s[0] + '-' + s[2]),
    pairProb.get(s[1] + '-' + s[2]),
  );
  const sets = [];
  for (let i = 0; i < nums.length; i++)
    for (let j = i + 1; j < nums.length; j++)
      for (let k = j + 1; k < nums.length; k++)
        sets.push([nums[i], nums[j], nums[k]]);
  // JS の Array.prototype.sort は安定ソート (ES2019+) — 同点は生成順を保つ
  return [...sets].sort((x, y) => pairMin(y) - pairMin(x));
}

function pmMix(ranked, anaNum, k, nAna) {
  const anaRanked = anaNum != null ? ranked.filter((s) => s.includes(anaNum)) : [];
  const out = anaRanked.slice(0, nAna).map((s) => s.join('-'));
  for (const s of ranked) {
    if (out.length >= k) break;
    const key = s.join('-');
    if (!out.includes(key)) out.push(key);
  }
  return out.slice(0, k);
}

// opts.corrScale > 0 のときだけマーカー補正版: 鉄板は素PM (scale0) のまま、
// バランス/勝負は補正済み強さの順位で組む (鉄板の後半回収が素PMを
// 下回る形しか作れなかったため。入れ子破れ207/2,260件)。
// opts.midBoost > 0 かつ opts.simMid4 (中盤隊列前4車) があるときだけ、
// バランスの順位付けに中盤ブーストを加える (2026-12-12分から)。
// 勝負は補正のみ、鉄板は素PMのまま。シミュが組めないレースでは
// 呼び出し側が simMid4 を渡さず、バランスは補正のみになる。
export function buildPlansPM(riders, anaNum, opts = {}) {
  const ctx = pmContext(riders);
  if (!ctx) return null;
  const rankedPlain = pmRankedSets(ctx);
  const teppan = pmMix(rankedPlain, anaNum, 4, 2);
  let ranked = rankedPlain;
  if (opts.corrScale > 0) {
    const corrCtx = pmContext(riders, { lineup: opts.lineup || null, scale: opts.corrScale });
    if (corrCtx) ranked = pmRankedSets(corrCtx);
  }
  let rankedBalance = ranked;
  const simMid4 = Array.isArray(opts.simMid4) && opts.simMid4.length >= 2
    ? opts.simMid4.slice(0, 4)
    : null;
  if (opts.midBoost > 0 && simMid4) {
    const midCtx = pmContext(riders, {
      lineup: opts.lineup || null,
      scale: opts.corrScale || 0,
      midSet: new Set(simMid4),
      midBoost: opts.midBoost,
    });
    if (midCtx) rankedBalance = pmRankedSets(midCtx);
  }
  return {
    teppan,
    balance: pmMix(rankedBalance, anaNum, 8, 2),
    shoubu: pmMix(ranked, anaNum, 12, 3),
  };
}

// PM単 (三連単・鉄板/バランス、2026-12-11 ユーザー採用「質が上がるなら導入」)
// PM三連複組の中でPL順列確率上位を選ぶ。鉄板は穴入り組の順列上位4点
// (穴制約版。無制約版は穴入り順列が35.7%・穴なし鉄板が40%のレースで
// 出るため、穴中心設計を守る穴制約版を採用)。バランスは鉄板4点に
// PMバランス組の順列上位を補充して8点 (鉄板⊆バランスを保証)。
// 測定 (凍結2,260R、theory-set/keirin-pmtan-20261211):
//   鉄板 7.88/64.55→11.95/77.87・7.35/53.35→10.00/72.62
//   バランス 14.78/54.76→25.40/82.40・13.27/62.23→24.25/69.42
//   勝負 (C2NU・新バランス入力) 33.01/76.67→33.63/79.56・33.89/73.30→34.87/75.90
// 勝負の方式 (C2NU) 自体は変えない。厳選・三連複・推奨への入力にはしない。
export function buildTanPM(riders, anaNum) {
  if (anaNum == null) return null;
  const ctx = pmContext(riders);
  if (!ctx) return null;
  const { p3 } = ctx;
  const pm = buildPlansPM(riders, anaNum);
  if (!pm) return null;
  const ordersInSets = (sets) => {
    const out = [];
    for (const s of sets) {
      const m = s.split('-').map(Number);
      for (const a of m) for (const b of m) {
        if (b === a) continue;
        for (const c of m) { if (c === a || c === b) continue; out.push([a, b, c]); }
      }
    }
    return out.filter((o) => p3(o[0], o[1], o[2]) != null)
      .sort((x, y) => p3(y[0], y[1], y[2]) - p3(x[0], x[1], x[2]))
      .map((o) => o.join('→'));
  };
  const anaTepSets = pm.teppan.filter((s) => s.split('-').map(Number).includes(anaNum));
  const teppan = ordersInSets(anaTepSets).slice(0, 4);
  if (teppan.length !== 4) return null;
  const balance = [...teppan];
  for (const o of ordersInSets(pm.balance)) {
    if (balance.length >= 8) break;
    if (!balance.includes(o)) balance.push(o);
  }
  if (balance.length !== 8) return null;
  return { teppan, balance };
}

// PM版 観察型差し替え (2026-12-14 ユーザー採用「三連複PM版の差し替えを
// 入れて」、2026-12-14 朝生成から plansPM の3段に適用):
// 観察型 = 展開シミュレーション5パターンいずれかのゴール1・2着の2人＋
// 中盤隊列の指定位置の1人の組。候補はパターン%合計の降順 (同点は素PL
// 組確率降順)。現行PM版の各段で素PL組確率が最下位の1組を観察型候補
// 上位と差し替える (鉄板は中盤3〜7番手型、バランス/勝負は中盤3・4番手型)。
// 点数据え置き。シミュが組めないレースでは現行PM版のまま。
// 測定 (theory-set/keirin-sim-goal12-mid-20261214、11/09〜12/12
// シミュ構築可2,355R): 鉄板 42.0/73.3→44.8/76.3、バランス
// 63.4/69.7→64.7/72.4、勝負 73.9/68.2→75.7/69.0 (前半/後半とも両方上)。
// 差し替え前のPM版は影集計用に呼び出し側が pmSwap.shadow に保存する。
// PM単・PL勝負・厳選・推奨・ワイド・現行三連複には使わない。
// 観察型差し替えの共通部品: 候補生成 (組/順列) と最下位1点の交換。
// 定義は測定 (theory-set/keirin-sim-goal12-mid-20261214、
// keirin-combination-discovery-20261214) と完全一致。
function obsSwapCtx(riders, sim) {
  if (!sim || !Array.isArray(sim.midOrder) || !Array.isArray(sim.pct)) return null;
  const ctx = pmContext(riders);
  if (!ctx) return null;
  const { p3 } = ctx;
  const setP = (s) => {
    const [a, b, c] = s;
    const v = p3(a, b, c);
    if (v == null) return 0;
    return v + p3(a, c, b) + p3(b, a, c) + p3(b, c, a) + p3(c, a, b) + p3(c, b, a);
  };
  const setKey = (s) => [...s].sort((a, b) => a - b).join('-');
  const goalPairs = [...'ABCDE'].map((k, i) => ({
    pct: sim.pct[i],
    pair: (sim['goal' + k] || []).slice(0, 2),
  })).filter((g) => g.pair.length === 2);
  if (!goalPairs.length) return null;
  const obsSets = (midIdx) => {
    const mid = sim.midOrder, cand = new Map();
    for (const g of goalPairs) {
      for (const i of midIdx) {
        const x = mid[i];
        if (x == null || g.pair.includes(x)) continue;
        const s = [...g.pair, x], k = setKey(s);
        const score = (cand.get(k)?.score || 0) + g.pct;
        cand.set(k, { set: [...s].sort((a, b) => a - b), score });
      }
    }
    return [...cand.values()].sort((a, b) => b.score - a.score || setP(b.set) - setP(a.set));
  };
  const obsOrders = (midIdx) => {
    const mid = sim.midOrder, cand = new Map();
    for (const g of goalPairs) {
      for (const i of midIdx) {
        const x = mid[i];
        if (x == null || g.pair.includes(x)) continue;
        for (const o of [[g.pair[0], g.pair[1], x], [g.pair[1], g.pair[0], x]]) {
          const k = o.join('→');
          const score = (cand.get(k)?.score || 0) + g.pct;
          cand.set(k, { ord: o, score });
        }
      }
    }
    return [...cand.values()].sort((a, b) =>
      b.score - a.score || (p3(...b.ord) || 0) - (p3(...a.ord) || 0));
  };
  // base の素PL確率最下位1点を観察型候補上位と交換する (点数据え置き)。
  // 重複判定は normKey (三連複は番号ソートで正規化) で行う。本線プランの
  // 組は未ソート表記 (例 "7-5-1") が混ざるため、文字列一致だと候補
  // "1-5-7" が既存組と重複して1点ムダになる (2026-12-14 初日に
  // 4レース5段で発生、ユーザー判断でコードのみ修正・当日分は据え置き)。
  const swapOne = (base, candKeys, probOf, normKey = (k) => k) => {
    if (!Array.isArray(base) || base.length < 2) return { picks: base, removed: [], added: [] };
    const ranked = [...base].sort((a, b) => probOf(b) - probOf(a));
    const out = [], seen = new Set();
    const push = (k) => {
      const n = normKey(k);
      if (seen.has(n)) return;
      seen.add(n);
      out.push(k);
    };
    for (const k of ranked) {
      if (out.length >= base.length - 1) break;
      push(k);
    }
    for (const k of candKeys) {
      if (out.length >= base.length) break;
      push(k);
    }
    for (const k of ranked) {
      if (out.length >= base.length) break;
      push(k);
    }
    const outKeys = new Set(out.map(normKey));
    const baseKeys = new Set(base.map(normKey));
    return {
      picks: out,
      removed: base.filter((k) => !outKeys.has(normKey(k))),
      added: out.filter((k) => !baseKeys.has(normKey(k))),
    };
  };
  // restrictSet (正規化済みキーのSet) が渡された場合、観察型候補は
  // その集合内の組だけに限る (上位段を差し替えない場合の入れ子維持用)。
  const swapTier = (base, midIdx, restrictSet = null) => swapOne(
    base,
    obsSets(midIdx).map((c) => setKey(c.set))
      .filter((k) => !restrictSet || restrictSet.has(k)),
    (k) => setP(k.split('-').map(Number)),
    (k) => setKey(k.split('-').map(Number)),
  );
  const swapOrderTier = (base, midIdx, restrictSet = null) => swapOne(
    base,
    obsOrders(midIdx).map((c) => c.ord.join('→'))
      .filter((k) => !restrictSet || restrictSet.has(k)),
    (k) => p3(...k.split('→').map(Number)) || 0,
  );
  return { swapTier, swapOrderTier };
}

export function swapPlansPMObs(plansPM, riders, sim) {
  if (!plansPM) return null;
  const c = obsSwapCtx(riders, sim);
  if (!c) return null;
  const teppan = c.swapTier(plansPM.teppan, [2, 3, 4, 5, 6]);
  const balance = c.swapTier(plansPM.balance, [2, 3]);
  const shoubu = c.swapTier(plansPM.shoubu, [2, 3]);
  return {
    plans: { teppan: teppan.picks, balance: balance.picks, shoubu: shoubu.picks },
    removed: { teppan: teppan.removed, balance: balance.removed, shoubu: shoubu.removed },
    added: { teppan: teppan.added, balance: balance.added, shoubu: shoubu.added },
  };
}

// 本線三連複 観察型差し替え (2026-12-14 ユーザー採用「底上げ出来る奴を」、
// 2026-12-14 朝生成から本線 plans に適用):
// 各段で素PL組確率最下位の1組を観察型 (ゴール1・2着＋中盤3・4番手型)
// 候補上位と差し替える。点数据え置き。厳選導出・F6d の後に適用する
// (Y型: 厳選プールは差し替え前の本線プラン基準のまま変えない)。
// 当初測定 (theory-set/keirin-combination-discovery-20261214、2,424R) は
// 的中判定が文字列一致で未ソート表記の組を数え漏らしていた。正規化評価
// (keirin-obsswap-dupfix-20261214、2,427R) では鉄板 32.4/71.1→38.6/78.3、
// バランス 55.5/67.3→58.4/70.5 は両方上だが、勝負 69.7/68.0→71.5/67.3 は
// 的中上・回収下でゲート不通過。ユーザー判断 (2026-12-14「本線勝負の
// 差し替えだけ止めて」) で 2026-12-15 朝生成分から勝負段は差し替え対象外
// (opts.swapShoubu=false)。その場合、入れ子 (鉄板⊆バランス⊆勝負) を
// 保つため、バランス追加組が勝負に無いレース (約55%) ではバランス差し替え
// を見送り、鉄板候補は差し替え後バランス内の組に限る (候補を勝負内に限る
// 制限形はバランス前半回収が下がったため不採用。見送り形+鉄板制限形は
// 鉄板・バランスとも前半/後半両方上を維持)。
// 差し替え前の本線は影集計用に呼び出し側が obsSwap.shadow に保存する。
// シミュが組めないレースは現行のまま。
export function swapPlansObs(plans, riders, sim, opts = {}) {
  if (!plans) return null;
  const c = obsSwapCtx(riders, sim);
  if (!c) return null;
  const normKey = (k) => String(k).split('-').map(Number).sort((a, b) => a - b).join('-');
  const normSet = (list) => new Set((list || []).map(normKey));
  const noSwap = (list) => ({ picks: list, removed: [], added: [] });
  let teppan, balance, shoubu;
  if (opts.swapShoubu === false) {
    shoubu = noSwap(plans.shoubu);
    const shoSet = normSet(plans.shoubu);
    balance = c.swapTier(plans.balance, [2, 3]);
    // 追加組が勝負に無いと入れ子 (バランス⊆勝負) が崩れるため見送る。
    if (balance.added.some((k) => !shoSet.has(normKey(k)))) {
      balance = noSwap(plans.balance);
    }
    teppan = c.swapTier(plans.teppan, [2, 3], normSet(balance.picks));
    // バランスで外れた組が鉄板に残る等で入れ子が崩れる場合は段階的に戻す。
    const subset = (list, set) => (list || []).every((k) => set.has(normKey(k)));
    if (!subset(teppan.picks, normSet(balance.picks))) {
      teppan = noSwap(plans.teppan);
      if (!subset(teppan.picks, normSet(balance.picks))) {
        balance = noSwap(plans.balance);
        teppan = c.swapTier(plans.teppan, [2, 3], normSet(balance.picks));
        if (!subset(teppan.picks, normSet(balance.picks))) teppan = noSwap(plans.teppan);
      }
    }
  } else {
    teppan = c.swapTier(plans.teppan, [2, 3]);
    balance = c.swapTier(plans.balance, [2, 3]);
    shoubu = c.swapTier(plans.shoubu, [2, 3]);
  }
  return {
    plans: { teppan: teppan.picks, balance: balance.picks, shoubu: shoubu.picks },
    removed: { teppan: teppan.removed, balance: balance.removed, shoubu: shoubu.removed },
    added: { teppan: teppan.added, balance: balance.added, shoubu: shoubu.added },
  };
}

// PM単バランス 観察型差し替え (2026-12-14 ユーザー採用「底上げ出来る奴を」、
// 2026-12-14 朝生成から plansTan.balance に適用):
// 素PL順列確率最下位の1点を観察型順列 (ゴール1・2着の並び＋中盤3・4番手
// が3着) 候補上位と差し替える。点数据え置き。厳選・PL勝負の導出の後に
// 適用する (Y型: PL勝負の入力バランスは差し替え前のまま変えない)。
// 測定 (同上、2,424R): バランス 25.2/77.9→26.9/81.7 (前半/後半とも
// 両方上)。鉄板は厳密ゲート不通過のため入れない。差し替え前のバランスは
// 影集計用に呼び出し側が obsSwap.shadow に保存する。
export function swapTanBalanceObs(balance, riders, sim, opts = {}) {
  if (!Array.isArray(balance)) return null;
  const c = obsSwapCtx(riders, sim);
  if (!c) return null;
  // opts.restrictTo (順列文字列の配列) が渡された場合、候補はその中の
  // 順列だけに限る (A案で勝負側を交換せず入れ子を保つため)。
  const restrictSet = Array.isArray(opts.restrictTo) ? new Set(opts.restrictTo) : null;
  return c.swapOrderTier(balance, [2, 3], restrictSet);
}

// ワイド補正PL+シミュブースト2点 (2026-12-11 ユーザー採用
// 「的中率回収率アップする方で」→同日「増える方で」シミュブースト版へ切替、
// 2026-12-12 朝生成から prediction.wide を置き換え):
// PL組確率 (両者3着内確率) の上位2組を「a-b」形式で返す。強さには
// PM版と同じマーカー補正 (z += 0.35×0.6×markerScore) を入れる。
// opts.simMid4 (展開シミュレーション scenarioSim の中盤隊列 midOrder
// 先頭4車) が渡された場合、その4車同士の組の組確率に opts.simBoost
// (既定2.0) を掛けて順位付けする。シミュが組めないレースでは呼び出し側が
// simMid4 を渡さず、補正PL素のままになる (フォールバック)。
// 測定 (シミュ可能2,100R、theory-set/keirin-sim-front4-20261211):
//   補正PL素 63.7/86.2・64.8/79.4 → 補正PL+中盤前4車×2 65.8/87.3・65.5/79.9
//   (前半/後半とも的中・回収上、点数据え置き)。
// 補正PL素・素PL2点は週次レビューの影集計で追う。
// ライン情報が無いレースではマーカー全0で素PLと一致する (安全)。
// 組めない場合 (tokuten 3人未満) は null を返し、呼び出し側が現行ワイドに
// フォールバックする。ワイドは印・穴・三連複/三連単・厳選・推奨の入力に
// 使われていないため、置き換えの波及はない (波及監査済み)。
export function buildWidePL(riders, lineup, opts = {}) {
  const corrScale = opts.corrScale ?? PM_CORR_SCALE;
  const ctx = corrScale > 0
    ? pmContext(riders, { lineup: lineup || null, scale: corrScale })
    : pmContext(riders);
  if (!ctx) return null;
  const { pairProb } = pmPairProb(ctx);
  const simMid4 = Array.isArray(opts.simMid4) && opts.simMid4.length >= 2
    ? new Set(opts.simMid4.slice(0, 4))
    : null;
  const simBoost = simMid4 ? (opts.simBoost ?? 2.0) : 1.0;
  const score = ([k, p]) => {
    if (!simMid4 || simBoost === 1.0) return p;
    const [a, b] = k.split('-').map(Number);
    return simMid4.has(a) && simMid4.has(b) ? p * simBoost : p;
  };
  const pairs = [...pairProb.entries()].sort((x, y) => score(y) - score(x)).map(([k]) => k);
  if (pairs.length < 2) return null;
  return pairs.slice(0, 2);
}

// 中盤1・2番手連動形 (2026-12-15 ユーザー採用「的中率回収率アップで」、
// 2026-12-16 朝生成から適用):
// ユーザー観察「展開シミュレーション5パターンの目安1番高いのの中盤の
// 先頭か2番手に並んでる選手が来る」(中盤隊列は5パターン共通のため実質
// 中盤1・2番手)。既存の観察型差し替え (5パターンのゴール1・2着＋中盤
// 3・4番手、2026-12-14採用) を土台にした上で、その上に重ねる形。
// 測定 (theory-set/keirin-best-combination-20261215、11/09〜12/14
// sim構築可2,498R、正規化評価、基準は観察型差し替え後の採用形):
//   本線連動 (勝負→バランス→鉄板、保護+制限、入れ子破れ0件):
//     鉄板 39.5/73.9→45.4/76.0、バランス 56.7/69.5→61.1/73.6、
//     勝負 69.6/68.6→75.5/71.2 (後半回収のみ−0.7)
//   PM連動: 鉄板 44.6/75.8→45.5/78.8、バランス 64.4/72.4→64.5/72.9、
//     勝負 75.7/69.6→75.7/69.7
//   PM単鉄板連動: 10.5/73.3→15.3/81.2 (バランスは採用形維持)
//   ワイド中盤1-2ペア+現行1点: 65.5/85.1→65.9/86.5 (払戻照合2,422R)
// 定義は測定 (keirin-sim-mid12-nesting-20261215) と完全一致:
//   差替w = 弱いw組 (素PL組確率/順列確率最下位) を外し候補上位で埋める
//   (外した組が候補上位なら戻る)。候補は素PL確率降順。
//   本線: 勝負 both12差替2 (バランス保護) → バランス both12差替2
//     (候補∈新しい勝負、鉄板保護) → 鉄板 either12差替2 (候補∈新しい
//     バランス)。both12=中盤1・2両方含む組、either12=どちらか含む組。
//   PM版: 鉄板 m1 (中盤1番手含む組) 差替1、追加組をバランス・勝負へも
//     入れる (下位段保護の差替1)。
//   PM単鉄板: both12top3 (中盤1・2両方が3着内に入る順列) 差替2。
//   影集計用: 厳選T10 m12top2 (中盤1・2が1・2着) 差替2、
//     PL勝負 both12top3 差替2 (記録のみ、本番変更なし)。
// 点数据え置き。シミュが組めないレースは従来形のまま。
function mid12Ctx(riders, sim) {
  if (!sim || !Array.isArray(sim.midOrder) || sim.midOrder.length < 2) return null;
  const ctx = pmContext(riders);
  if (!ctx) return null;
  const { p3 } = ctx;
  const setP = (s) => {
    const [a, b, c] = s;
    const v = p3(a, b, c);
    if (v == null) return 0;
    return v + p3(a, c, b) + p3(b, a, c) + p3(b, c, a) + p3(c, a, b) + p3(c, b, a);
  };
  const normKey = (s) => (Array.isArray(s) ? s : String(s).split('-').map(Number))
    .slice().sort((a, b) => a - b).join('-');
  const keyNums = (k) => String(k).split('-').map(Number);
  const nums = (riders || []).map((r) => r.num);
  const m1 = sim.midOrder[0], m2 = sim.midOrder[1];
  // 目安最高パターンのゴール1・2着 (bothPos 候補用、2026-12-16 追加)
  const goalPairs = [...'ABCDE'].map((k, i) => ({ pct: (sim.pct || [])[i], pair: (sim['goal' + k] || []).slice(0, 2) }))
    .filter((g) => g.pair.length === 2);
  const bestPair = goalPairs.length
    ? goalPairs.reduce((m, g) => (g.pct > m.pct ? g : m), goalPairs[0]).pair : null;
  // E「捲り・自力決着」パターンのゴール1・2着 (E並び定義用、2026-12-17 追加)
  const ePair = (sim.goalE || []).slice(0, 2);
  const eOrderPair = ePair.length === 2 ? ePair : null;
  const combos3 = (arr) => {
    const out = [];
    for (let i = 0; i < arr.length; i++)
      for (let j = i + 1; j < arr.length; j++)
        for (let k = j + 1; k < arr.length; k++) out.push([arr[i], arr[j], arr[k]]);
    return out;
  };
  const candSets = (kind, within = null) => {
    let all = combos3(nums).map((s) => ({ set: s, key: normKey(s), p: setP(s) }));
    if (kind === 'both12') all = all.filter((c) => c.set.includes(m1) && c.set.includes(m2));
    if (kind === 'either12') all = all.filter((c) => c.set.includes(m1) || c.set.includes(m2));
    if (kind === 'm1') all = all.filter((c) => c.set.includes(m1));
    if (within) { const w = new Set(within.map(normKey)); all = all.filter((c) => w.has(c.key)); }
    return all.sort((a, b) => b.p - a.p);
  };
  const swapFuku = (base, cand, w, protect = null) => {
    if (!base || !base.length) return null;
    const ranked = [...base].map(normKey)
      .sort((a, b) => setP(keyNums(b)) - setP(keyNums(a)));
    const prot = new Set((protect || []).map(normKey));
    const removable = ranked.filter((k) => !prot.has(k));
    const remove = new Set(removable.slice(Math.max(0, removable.length - w)));
    const out = ranked.filter((x) => !remove.has(x));
    for (const c of cand) { if (out.length >= base.length) break; if (!out.includes(c.key)) out.push(c.key); }
    for (const k of ranked) { if (out.length >= base.length) break; if (!out.includes(k)) out.push(k); }
    return out;
  };
  const candOrders = (kind) => {
    const out = [];
    for (const a of nums) for (const b of nums) {
      if (b === a) continue;
      for (const c of nums) {
        if (c === a || c === b) continue;
        if (kind === 'm12top2' && !((a === m1 || a === m2) && (b === m1 || b === m2))) continue;
        if (kind === 'both12top3' && !([a, b, c].includes(m1) && [a, b, c].includes(m2))) continue;
        if (kind === 'bothPos' && !(bestPair && bestPair.includes(a) && bestPair.includes(b))) continue;
        if (kind === 'eitherBestGoal' && !(bestPair && (bestPair.includes(a) || bestPair.includes(b) || bestPair.includes(c)))) continue;
        // E並び適合 + 目安最高対のどちらかを含む (現行除外条件を維持)
        if (kind === 'eOrder' && !(eOrderPair && bestPair &&
          !(eOrderPair.includes(c) && !eOrderPair.includes(a) && !eOrderPair.includes(b)) &&
          (bestPair.includes(a) || bestPair.includes(b) || bestPair.includes(c)))) continue;
        out.push({ ord: [a, b, c], key: [a, b, c].join('→'), p: p3(a, b, c) || 0 });
      }
    }
    return out.sort((x, y) => y.p - x.p);
  };
  const swapTan = (base, cand, w) => {
    if (!base || !base.length) return null;
    const ranked = [...base].sort((a, b) =>
      (p3(...String(b).split('→').map(Number)) || 0) - (p3(...String(a).split('→').map(Number)) || 0));
    const out = ranked.slice(0, Math.max(0, base.length - w));
    for (const c of cand) { if (out.length >= base.length) break; if (!out.includes(c.key)) out.push(c.key); }
    for (const k of ranked) { if (out.length >= base.length) break; if (!out.includes(k)) out.push(k); }
    return out;
  };
  const diff = (base, picks, normalize) => {
    const key = normalize ? normKey : (k) => k;
    const baseKeys = new Set((base || []).map(key));
    const pickKeys = new Set((picks || []).map(key));
    return {
      removed: (base || []).filter((k) => !pickKeys.has(key(k))),
      added: (picks || []).filter((k) => !baseKeys.has(key(k))),
    };
  };
  return { m1, m2, bestPair, eOrderPair, normKey, candSets, swapFuku, candOrders, swapTan, diff };
}

// 本線三連複 連動形。base は観察型差し替え後の本線 plans。
export function cascadeMainMid12(plans, riders, sim) {
  if (!plans) return null;
  const c = mid12Ctx(riders, sim);
  if (!c) return null;
  const shoubu = c.swapFuku(plans.shoubu, c.candSets('both12'), 2, plans.balance);
  const balance = c.swapFuku(plans.balance, c.candSets('both12', shoubu), 2, plans.teppan);
  const teppan = c.swapFuku(plans.teppan, c.candSets('either12', balance), 2);
  if (!teppan || !balance || !shoubu) return null;
  const out = { teppan, balance, shoubu };
  const removed = {}, added = {};
  for (const t of ['teppan', 'balance', 'shoubu']) {
    const d = c.diff(plans[t], out[t], true);
    removed[t] = d.removed; added[t] = d.added;
  }
  return { plans: out, removed, added };
}

// PM版 連動形。base は観察型差し替え後の plansPM。
export function cascadePMMid12(plansPM, riders, sim) {
  if (!plansPM) return null;
  const c = mid12Ctx(riders, sim);
  if (!c) return null;
  const teppan = c.swapFuku(plansPM.teppan, c.candSets('m1'), 1);
  if (!teppan) return null;
  const addedKeys = teppan.filter((k) => !plansPM.teppan.map(c.normKey).includes(k));
  let balance = plansPM.balance.map(c.normKey);
  let shoubu = plansPM.shoubu.map(c.normKey);
  for (const a of addedKeys) {
    if (!balance.includes(a)) balance = c.swapFuku(balance, [{ key: a }], 1, teppan);
    if (!shoubu.includes(a)) shoubu = c.swapFuku(shoubu, [{ key: a }], 1, balance);
  }
  const out = { teppan, balance, shoubu };
  const removed = {}, added = {};
  for (const t of ['teppan', 'balance', 'shoubu']) {
    const d = c.diff(plansPM[t], out[t], true);
    removed[t] = d.removed; added[t] = d.added;
  }
  return { plans: out, removed, added };
}

// PM単鉄板 連動形 (鉄板のみ。バランスは観察型差し替え後の採用形を維持)。
export function swapTanTeppanMid12(teppan, riders, sim) {
  if (!Array.isArray(teppan) || !teppan.length) return null;
  const c = mid12Ctx(riders, sim);
  if (!c) return null;
  const picks = c.swapTan(teppan, c.candOrders('both12top3'), 2);
  if (!picks) return null;
  const d = c.diff(teppan, picks, false);
  return { picks, removed: d.removed, added: d.added };
}

// ワイド 中盤1-2ペア+現行1点。base は補正PL+シミュブースト2点。
export function wideMid12(wide, sim) {
  if (!Array.isArray(wide) || !wide.length) return null;
  if (!sim || !Array.isArray(sim.midOrder) || sim.midOrder.length < 2) return null;
  const normKey = (s) => (Array.isArray(s) ? s : String(s).split('-').map(Number))
    .slice().sort((a, b) => a - b).join('-');
  const pair = normKey([sim.midOrder[0], sim.midOrder[1]]);
  const cur = wide.map(normKey).filter((x) => x !== pair);
  const picks = [pair, cur[0]].filter(Boolean);
  if (picks.length < 2) return null;
  const baseKeys = new Set(wide.map(normKey));
  const pickKeys = new Set(picks);
  return {
    picks,
    removed: wide.filter((k) => !pickKeys.has(normKey(k))),
    added: picks.filter((k) => !baseKeys.has(k)),
  };
}

// 影集計用: 順列リストへの mid12 差替2 (記録のみ、本番には使わない)。
// kind: 'm12top2' (厳選T10) / 'both12top3' (PL勝負)。
export function shadowOrdersMid12(orders, riders, sim, kind) {
  if (!Array.isArray(orders) || !orders.length) return null;
  const c = mid12Ctx(riders, sim);
  if (!c) return null;
  return c.swapTan(orders, c.candOrders(kind), 2);
}

// 影集計用: 本線厳選T10の除外形 (2026-12-17 ユーザー指示「本線厳選T10の
// 除外形を影集計に入れて」)。目安最高パターンのゴール1・2着のどちらも
// 含まない順列を除外し、条件を満たす候補 (素PL確率降順) で同点数まで
// 補充する。測定 (theory-set/keirin-rikutsu-gensen-exclude-20261217、
// 厳選保存分787R): 現行T10 33.3/69.9 → 33.8/75.2 (前半32.1/65.1→
// 32.8/66.6・後半34.5/74.7→34.8/83.9、両半分両方上・最大配当除きも上、
// 除外対象5.5%)。記録のみで本番の厳選には使わない。B候補800R再判定と
// 混ぜない。
export function shadowT10ExcludeBestGoal(orders, riders, sim) {
  if (!Array.isArray(orders) || !orders.length) return null;
  const c = mid12Ctx(riders, sim);
  if (!c) return null;
  const cand = c.candOrders('eitherBestGoal');
  if (!cand.length || !c.bestPair) return null;
  const G = new Set(c.bestPair);
  const out = orders.filter((k) => String(k).split('→').map(Number).some((x) => G.has(x)));
  for (const x of cand) { if (out.length >= orders.length) break; if (!out.includes(x.key)) out.push(x.key); }
  if (out.length !== orders.length) return null;
  const d = c.diff(orders, out, false);
  return { picks: out, removed: d.removed, added: d.added };
}

// 理屈版の厳選セット三連単 (2026-12-16 ユーザー指示「理屈版の厳選
// セット三連単はコレにして」): 厳選T10 (的中重視12点) に mid12 差替2
// (中盤1・2が1・2着の順列、既存の影集計形) を適用し、その上に
// bothPos 差替2 (目安最高パターンのゴール1・2着を順列の1・2着位置に
// 置く候補) を重ねる。測定 (theory-set/keirin-sim-goal12-tan-gensen-
// 20261216、厳選保存分715R): 現行T10 33.7/69.9 → bothPos差替2単独
// 37.6/72.3、mid12影重ね 39.2/77.3 (前半/後半とも両方上)。
// 理屈版表示専用で、本線・PM版の厳選には使わない。点数据え置き。
export function buildRikutsuGensenTan(orders, riders, sim) {
  if (!Array.isArray(orders) || !orders.length) return null;
  const c = mid12Ctx(riders, sim);
  if (!c) return null;
  const step1 = c.swapTan(orders, c.candOrders('m12top2'), 2);
  if (!step1) return null;
  const picks = c.swapTan(step1, c.candOrders('bothPos'), 2);
  if (!picks || picks.length !== orders.length) return null;
  const d = c.diff(orders, picks, false);
  return { picks, removed: d.removed, added: d.added };
}

// 理屈版厳選のE並び定義 (2026-12-17 ユーザー指示。測定数字が下がる
// ことを見た上で「理屈版に適用」): E「捲り・自力決着」パターンの
// ゴール想定1・2着の車が順列に1車だけ含まれる場合は必ず1着か2着
// 位置、2車とも含まれる場合はどちらか少なくとも1車が1着か2着位置。
// 違反 = 3着位置の車がE対に含まれ1・2着位置のどちらもE対でない順列。
// 違反順列を除外し、定義適合+目安最高対どちらかを含む候補 (素PL確率
// 降順) で同点数補充する。測定 (theory-set/keirin-gensen-e-order-
// 20261217、厳選保存分787R): 理屈版現行 39.5/79.1 → 30.7/59.9
// (両半分とも両方下、厳密ゲート不通過)。理屈版表示専用で、本線・
// PM版の厳選には使わない。点数据え置き。
export function rikutsuGensenEOrder(orders, riders, sim) {
  if (!Array.isArray(orders) || !orders.length) return null;
  const c = mid12Ctx(riders, sim);
  if (!c || !c.eOrderPair || !c.bestPair) return null;
  const E = c.eOrderPair;
  const violates = (k) => {
    const o = String(k).split('→').map(Number);
    return E.includes(o[2]) && !E.includes(o[0]) && !E.includes(o[1]);
  };
  const out = orders.filter((k) => !violates(k));
  for (const x of c.candOrders('eOrder')) {
    if (out.length >= orders.length) break;
    if (!out.includes(x.key)) out.push(x.key);
  }
  if (out.length !== orders.length) return null;
  const d = c.diff(orders, out, false);
  return { picks: out, removed: d.removed, added: d.added };
}

// 厳選三連単へのシミュレーション買い目差し替え (2026-12-17
// ユーザー指示「的中率回収率共にアップを見込んで今からの残りレースに
// 適用」。当初影集計予定から同日夜に本番適用へ変更)。5パターンのゴール想定から作る候補を、素PL順列確率の
// 弱い点と差し替えて k 点まで入れる (既に含まれる候補は数える)。
// kind: 'pairPos' = 各パターンのゴール1・2着を1・2着位置に置く順列
//   (3着は素PL上位2車+逆順1点、パターン目安%降順で候補化)
//       'goalfin' = 各パターンのゴール想定並びと決着想定並び
//   (パターン目安%降順、各パターンで goal→fin の順)
// 測定 (theory-set/keirin-rikutsu-gensen-sim-picks-20261217、厳選
// 保存分787R): 本線厳選 (除外形) 33.8/75.2 → pairPos5点差替
// 37.9/80.9、理屈版厳選E並び適用前 (除外形まで) 39.5/79.1 →
// goalfin2点差替 40.4/80.9 (いずれも両半分両方上・最大配当除きも上)。
// 約90形探索+過去累積の選択バイアスがある。旧形は影として保存し
// 週次別集計⑪で比較する。B候補800R再判定・除外形旧形影・E並び
// 旧形影と混ぜない。点数据え置き。
export function shadowGensenSimPicks(orders, riders, sim, kind, k) {
  if (!Array.isArray(orders) || !orders.length || !sim || !Array.isArray(sim.pct)) return null;
  const ctx = pmContext(riders);
  if (!ctx) return null;
  const { p3 } = ctx;
  const key = (o) => o.join('→');
  const pats = [...'ABCDE'].map((kk, i) => ({
    k: kk, pct: sim.pct[i],
    goal: (sim['goal' + kk] || []).slice(0, 3),
    fin: (sim['fin' + kk] || []).slice(0, 3),
    pair: (sim['goal' + kk] || []).slice(0, 2),
  })).filter((g) => g.goal.length === 3)
    .sort((a, b) => b.pct - a.pct);
  if (!pats.length) return null;
  let list = [];
  if (kind === 'goalfin') {
    list = pats.flatMap((g) => [key(g.goal), key(g.fin)]);
  } else if (kind === 'pairPos') {
    for (const g of pats) {
      const thirds = (riders || []).map((x) => x.num).filter((n) => !g.pair.includes(n))
        .sort((a, b) => (p3(g.pair[0], g.pair[1], b) || 0) - (p3(g.pair[0], g.pair[1], a) || 0));
      for (const t of thirds.slice(0, 2)) list.push(key([g.pair[0], g.pair[1], t]));
      if (thirds.length) list.push(key([g.pair[1], g.pair[0], thirds[0]]));
    }
  } else return null;
  const riderNums = new Set((riders || []).map((r) => r.num));
  const seen = new Set(), cands = [];
  for (const x of list) {
    if (seen.has(x)) continue;
    // 欠場等で出走表に無い車を含む候補は入れない
    if (x.split('→').map(Number).some((n) => !riderNums.has(n))) continue;
    seen.add(x); cands.push(x);
  }
  const target = cands.slice(0, k);
  const candKeys = new Set(target);
  const out = [...orders];
  for (const c of target) {
    if (out.includes(c)) continue;
    let wi = -1, wp = Infinity;
    out.forEach((kk, i) => {
      if (candKeys.has(kk)) return;
      const o = String(kk).split('→').map(Number);
      const p = p3(o[0], o[1], o[2]) || 0;
      if (p < wp) { wp = p; wi = i; }
    });
    if (wi < 0) break;
    out[wi] = c;
  }
  if (out.length !== orders.length || new Set(out).size !== out.length) return null;
  const baseKeys = new Set(orders), pickKeys = new Set(out);
  return {
    picks: out,
    removed: orders.filter((x) => !pickKeys.has(x)),
    added: out.filter((x) => !baseKeys.has(x)),
  };
}

// 理屈版厳選のA基準形 (2026-12-18 ユーザー指示「aが一番高いなら
// 今日からaで」「理屈版だけA基準に変えて」): 現行理屈版厳選
// (bothPos形+除外形+goalfin2点差替) の上に、Aパターンのゴール
// 1・2着対を1・2着位置に置く順列 (3着=素PL上位2車+逆順1点) を
// 弱い点と2点差し替える。測定 (theory-set/keirin-d-pattern-goal12-
// 20261218、厳選保存分787R): 現行40.4/80.9 → 40.8/82.4 (前半
// 38.9/71.5→39.7/73.2・後半41.9/90.3→41.9/91.6、全体両方上だが
// 後半的中横ばいで厳密ゲート不通過)。A対が実際の1・2着に入る割合は
// 74.7%で5パターン最高 (目安最高74.0%)。理屈版表示専用で、本線・
// PM版の厳選には使わない。点数据え置き。
export function rikutsuGensenAPairPos(orders, riders, sim) {
  if (!Array.isArray(orders) || !orders.length || !sim) return null;
  const pair = (sim.goalA || []).slice(0, 2);
  if (pair.length !== 2) return null;
  const ctx = pmContext(riders);
  if (!ctx) return null;
  const { p3 } = ctx;
  const riderNums = new Set((riders || []).map((r) => r.num));
  if (pair.some((n) => !riderNums.has(n))) return null;
  const thirds = (riders || []).map((x) => x.num).filter((n) => !pair.includes(n))
    .sort((a, b) => (p3(pair[0], pair[1], b) || 0) - (p3(pair[0], pair[1], a) || 0));
  const list = [];
  for (const t of thirds.slice(0, 2)) list.push([pair[0], pair[1], t].join('→'));
  if (thirds.length) list.push([pair[1], pair[0], thirds[0]].join('→'));
  const target = [...new Set(list)].slice(0, 2);
  const candKeys = new Set(target);
  const out = [...orders];
  for (const c of target) {
    if (out.includes(c)) continue;
    let wi = -1, wp = Infinity;
    out.forEach((kk, i) => {
      if (candKeys.has(kk)) return;
      const o = String(kk).split('→').map(Number);
      const pp = p3(o[0], o[1], o[2]) || 0;
      if (pp < wp) { wp = pp; wi = i; }
    });
    if (wi < 0) break;
    out[wi] = c;
  }
  if (out.length !== orders.length || new Set(out).size !== out.length) return null;
  const baseKeys = new Set(orders), pickKeys = new Set(out);
  return {
    picks: out,
    removed: orders.filter((x) => !pickKeys.has(x)),
    added: out.filter((x) => !baseKeys.has(x)),
  };
}

// 本線厳選への追加3種差し替え (2026-12-19 ユーザー指示「あと追加で、
// 1.両方1.2着+後方3車のどれか。2.どちらか1.2着+後方3車の2車。
// 3.どちらか1.2着+中団から1車(3.4車目)+後方3車から1車」→測定後に
// 「本線に今日から入れる」): 読みP (位置定義) の追加3種候補を本線厳選
// (除外形+pairPos5点差替) の弱い点と配分2/1/1で計4点差し替える。
//   追加1: 5パターンいずれかのゴール1・2着両方が1・2着位置、3着は後方3車 (中盤5・6・7車目)
//   追加2: ゴール1・2着どちらかが1・2着位置、残り2車は後方3車から
//   追加3: ゴール1・2着どちらかが1・2着位置、残りは中盤3・4車目の1車+後方3車の1車
// 候補は素PL確率降順、配分上位を差し替え対象にする (既に含まれる候補は
// 数える)。測定 (theory-set/keirin-rikutsu-add3-types-20261219、厳選保存分
// 787R): 本線37.9/80.9 → 39.1/89.2 (前半36.9/73.5→37.9/86.8・後半
// 38.8/88.3→40.4/91.6、両半分両方上・最大配当除きも両半分上、厳密
// ゲート通過)。配分探索約120形の選択バイアスあり。旧形は影として保存し
// 週次別集計⑬で比較する。理屈版・PM版の厳選には使わない。点数据え置き。
export function t10Add3TypesP(orders, riders, sim) {
  if (!Array.isArray(orders) || !orders.length || !sim || !Array.isArray(sim.midOrder)) return null;
  const ctx = pmContext(riders);
  if (!ctx) return null;
  const { p3 } = ctx;
  const riderNums = new Set((riders || []).map((r) => r.num));
  const at = (idxs) => new Set(idxs.map((i) => sim.midOrder[i]).filter((x) => x != null && riderNums.has(x)));
  const rear = at([4, 5, 6]), m34 = at([2, 3]);
  const goalPairs = [...'ABCDE'].map((k) => (sim['goal' + k] || []).slice(0, 2))
    .filter((p) => p.length === 2 && p.every((n) => riderNums.has(n)));
  if (!goalPairs.length || !rear.size) return null;
  const nums = (riders || []).map((r) => r.num);
  const allOrders = [];
  for (const a of nums) for (const b of nums) if (b !== a)
    for (const c of nums) if (c !== a && c !== b) allOrders.push([a, b, c]);
  const match = (o, kind) => goalPairs.some((g) => {
    const inTop2 = o.slice(0, 2).filter((x) => g.includes(x)).length;
    const rest = o.filter((x) => !g.includes(x));
    if (kind === 1) return inTop2 === 2 && rear.has(o[2]);
    if (kind === 2) return inTop2 === 1 && rest.length === 2 && rest.every((x) => rear.has(x));
    return inTop2 === 1 && rest.length === 2 &&
      ((m34.has(rest[0]) && rear.has(rest[1])) || (m34.has(rest[1]) && rear.has(rest[0])));
  });
  const lists = [1, 2, 3].map((kind) =>
    allOrders.filter((o) => match(o, kind))
      .map((o) => ({ key: o.join('→'), p: p3(o[0], o[1], o[2]) || 0 }))
      .sort((a, b) => b.p - a.p).map((x) => x.key));
  const alloc = [2, 1, 1];
  const target = [...new Set(alloc.flatMap((k, i) => lists[i].slice(0, k)))];
  if (!target.length) return null;
  const candKeys = new Set(target);
  const out = [...orders];
  for (const c of target) {
    if (out.includes(c)) continue;
    let wi = -1, wp = Infinity;
    out.forEach((kk, i) => {
      if (candKeys.has(kk)) return;
      const o = String(kk).split('→').map(Number);
      const pp = p3(o[0], o[1], o[2]) || 0;
      if (pp < wp) { wp = pp; wi = i; }
    });
    if (wi < 0) break;
    out[wi] = c;
  }
  if (out.length !== orders.length || new Set(out).size !== out.length) return null;
  const baseKeys = new Set(orders), pickKeys = new Set(out);
  return {
    picks: out,
    removed: orders.filter((x) => !pickKeys.has(x)),
    added: out.filter((x) => !baseKeys.has(x)),
  };
}

// 理屈版 (2026-12-16 ユーザー指示「私の理屈の方を切り替えスイッチで
// 入れてください」): ユーザーの理屈3種類の組だけで構成する検証版。
// 現行版/PM版と並ぶ切り替え表示専用で、本線・PM版・中盤1・2連動形・
// 厳選・推奨の入力には一切使わない。
// 解釈 (中団=中盤隊列、決着の先頭1・2=5パターンのゴール1・2着):
//   種1: ゴール1・2着両方 + 中盤3・4・6・7番手のどれか1車
//   種2: ゴール1・2着どちらか1車 + 中盤5・6・7番手から2車
//   種3: ゴール1・2着どちらか1車 + 中盤3・4番手どちらか1車
//        + 中盤6・7番手どちらか1車
// 候補は素PL確率降順 (目安%順より測定が上)。配分は過去検証
// (theory-set/keirin-rikutsu-20261216、11/09〜12/15 sim構築可2,557R、
// 正規化評価) で一番良かった形:
//   三連複 鉄板4/0/0 43.6/79.6、バランス5/2/1 55.3/75.3、
//     勝負9/2/1 62.7/71.0 (入れ子破れ0件)
//   三連単 鉄板2/2/0 11.5/92.9、バランス6/2/0 24.1/85.6、
//     勝負10/2/0 33.1/83.5
//   ワイド2/0/0 64.0/86.3 (払戻照合2,422R)
// 種3は三連複鉄板・三連単・ワイドでは配分0が最良だった (種1が濃く、
// 種3候補は薄いため)。候補不足時は他種候補→全組PL順で補充し点数を守る。
// シミュが組めないレースは null (表示側は現行版表示+注記)。
export const RIKUTSU_QUOTAS = {
  fuku: { teppan: [4, 0, 0], balance: [5, 2, 1], shoubu: [9, 2, 1] },
  tan: { teppan: [2, 2, 0], balance: [6, 2, 0], shoubu: [10, 2, 0] },
  wide: [2, 0, 0],
};
export function buildPlansRikutsu(riders, sim) {
  if (!sim || !Array.isArray(sim.midOrder) || !Array.isArray(sim.pct)) return null;
  const ctx = pmContext(riders);
  if (!ctx) return null;
  const { p3 } = ctx;
  const setP = (s) => {
    const [a, b, c] = s;
    const v = p3(a, b, c);
    if (v == null) return 0;
    return v + p3(a, c, b) + p3(b, a, c) + p3(b, c, a) + p3(c, a, b) + p3(c, b, a);
  };
  const normKey = (s) => [...s].sort((a, b) => a - b).join('-');
  const nums = ctx.scored.map((r) => r.num).sort((a, b) => a - b);
  const mid = sim.midOrder;
  const at = (idxs) => new Set(idxs.map((i) => mid[i]).filter((x) => x != null));
  const m3467 = at([2, 3, 5, 6]), m567 = at([4, 5, 6]), m34 = at([2, 3]), m67 = at([5, 6]);
  const goalPairs = [...'ABCDE'].map((k, i) => ({
    pct: sim.pct[i],
    pair: (sim['goal' + k] || []).slice(0, 2),
  })).filter((g) => g.pair.length === 2);
  if (!goalPairs.length) return null;
  const typeMatch = (s, kind) => goalPairs.some((g) => {
    const inGoal = s.filter((x) => g.pair.includes(x));
    const rest = s.filter((x) => !g.pair.includes(x));
    if (kind === 1) return inGoal.length === 2 && rest.length === 1 && m3467.has(rest[0]);
    if (kind === 2) return inGoal.length === 1 && rest.length === 2 && rest.every((x) => m567.has(x));
    return inGoal.length === 1 && rest.length === 2 &&
      ((m34.has(rest[0]) && m67.has(rest[1])) || (m34.has(rest[1]) && m67.has(rest[0])));
  });
  const combos3 = [];
  for (let i = 0; i < nums.length; i++)
    for (let j = i + 1; j < nums.length; j++)
      for (let k = j + 1; k < nums.length; k++) combos3.push([nums[i], nums[j], nums[k]]);
  const candSets = [1, 2, 3].map((kind) =>
    combos3.filter((s) => typeMatch(s, kind))
      .map((s) => ({ key: normKey(s), set: s, p: setP(s) }))
      .sort((a, b) => b.p - a.p));
  const candOrders = [1, 2, 3].map((kind) => {
    const out = [];
    for (const c of candSets[kind - 1]) {
      const [a, b, d] = c.set;
      for (const o of [[a, b, d], [a, d, b], [b, a, d], [b, d, a], [d, a, b], [d, b, a]])
        out.push({ key: o.join('→'), p: p3(o[0], o[1], o[2]) || 0 });
    }
    return out.sort((a, b) => b.p - a.p);
  });
  const { pairProb } = pmPairProb(ctx);
  const candPairs = [1, 2, 3].map((kind) => {
    const seen = new Map();
    for (const c of candSets[kind - 1]) {
      for (const pr of [[c.set[0], c.set[1]], [c.set[0], c.set[2]], [c.set[1], c.set[2]]]) {
        const key = normKey(pr);
        if (!seen.has(key)) seen.set(key, { key, p: pairProb.get(key) || 0 });
      }
    }
    return [...seen.values()].sort((a, b) => b.p - a.p);
  });
  const build = (lists, quotas, fallbackAll) => {
    const out = [], seen = new Set();
    const take = (list, n) => {
      let got = 0;
      for (const c of list) {
        if (got >= n) break;
        if (seen.has(c.key)) continue;
        seen.add(c.key); out.push(c.key); got++;
      }
      return got;
    };
    let short = 0;
    quotas.forEach((q, i) => { short += q - take(lists[i], q); });
    if (short > 0) short -= take(lists.flat().sort((a, b) => b.p - a.p), short);
    if (short > 0 && fallbackAll) take(fallbackAll, short);
    return out;
  };
  const allSets = combos3.map((s) => ({ key: normKey(s), p: setP(s) })).sort((a, b) => b.p - a.p);
  const plans = {
    teppan: build(candSets, RIKUTSU_QUOTAS.fuku.teppan, allSets),
    balance: build(candSets, RIKUTSU_QUOTAS.fuku.balance, allSets),
    shoubu: build(candSets, RIKUTSU_QUOTAS.fuku.shoubu, allSets),
  };
  const plansTan = {
    teppan: build(candOrders, RIKUTSU_QUOTAS.tan.teppan, null),
    balance: build(candOrders, RIKUTSU_QUOTAS.tan.balance, null),
    shoubu: build(candOrders, RIKUTSU_QUOTAS.tan.shoubu, null),
  };
  const wide = build(candPairs, RIKUTSU_QUOTAS.wide, null);
  // 5車立ては組が10組しかないため勝負は10点上限 (PM版と同じ扱い)
  if (plans.teppan.length !== 4 || plans.balance.length !== 8 ||
      plans.shoubu.length !== Math.min(12, combos3.length)) return null;
  return { plans, plansTan, wide };
}

// 本線厳選への目安2位対pairPos2点差し替え (2026-12-21 ユーザー指示
// 「本線に今日から入れる」): 目安2位パターンの最終周回1・2着対を
// 1・2着位置に置く全順列を素PL順列確率降順に並べ、本線厳選12点に
// 既に無い候補の上位2点を、素PL最弱2点と差し替える (測定の
// swapWeakest と完全一致: 既存候補は数えず、常に新規2点を入れる)。
// 測定 (theory-set/keirin-weekly-improve-20261221、厳選保存+sim可
// 1,040R): 32.6/65.6 → 34.7/76.6 (最大配当除き63.8→71.5、前半
// 32.3/71.5→33.3/80.4、後半32.9/59.6→36.2/72.8、両半分両方上・
// 厳密ゲート通過)。留保: 土台の保存買い目は期間中に構成が変わって
// おり (除外形・sim差し替え・追加3種)、現行構成期間は253R
// (30.4/52.1→33.2/60.4) と小さく、45形探索+過去累積の選択
// バイアスがある。旧形は影として保存し週次別集計⑮で比較する。
// 理屈版・厳選（目安2位）版には使わない。点数据え置き。
// 目安順位の付け方は測定・buildGensenMeyasu2 と完全一致させる
// (pct昇順ソート後に反転)。
export function t10Meyasu2PairPos2(orders, riders, sim) {
  if (!Array.isArray(orders) || orders.length !== 12) return null;
  if (!sim || !Array.isArray(sim.pct) || sim.pct.length < 2) return null;
  const PAT = ['A', 'B', 'C', 'D', 'E'];
  const order = sim.pct.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]).reverse();
  const pattern = PAT[order[1][1]];
  const pair = (sim['fin' + pattern] || []).slice(0, 2);
  if (pair.length !== 2) return null;
  const ctx = pmContext(riders);
  if (!ctx) return null;
  const { p3 } = ctx;
  const riderNums = new Set((riders || []).map((r) => r.num));
  if (pair.some((n) => !riderNums.has(n))) return null;
  const [x, y] = pair;
  const candOrders = [];
  for (const t of (riders || []).map((r) => r.num)) {
    if (t === x || t === y) continue;
    candOrders.push([x, y, t], [y, x, t]);
  }
  const cands = candOrders
    .sort((a, b) => p3(b[0], b[1], b[2]) - p3(a[0], a[1], a[2]))
    .map((o) => o.join('→'))
    .filter((key) => !orders.includes(key));
  const scored = orders
    .map((key) => {
      const o = String(key).split('→').map(Number);
      return [key, p3(o[0], o[1], o[2]) || 0];
    })
    .sort((a, b) => a[1] - b[1]);
  // 候補順列が既に全部入っているレース (5車立て等) は測定どおり
  // 差し替え0〜1点で同点数を守る
  const drop = new Set(scored.slice(0, Math.min(2, cands.length)).map((entry) => entry[0]));
  const picks = orders.filter((key) => !drop.has(key));
  for (const c of cands) {
    if (picks.length >= 12) break;
    picks.push(c);
  }
  if (picks.length !== 12 || new Set(picks).size !== 12) return null;
  const baseKeys = new Set(orders), pickKeys = new Set(picks);
  return {
    picks, pattern, pair,
    removed: orders.filter((key) => !pickKeys.has(key)),
    added: picks.filter((key) => !baseKeys.has(key)),
  };
}

// 厳選（目安2位）版 (2026-12-19 ユーザー指示「厳選のみ予想をPMの替わりに
// 追加して今日のからでよい」): 展開シミュレーション5パターンの目安が
// 2番目に高いパターンの最終周回1・2着対を基準にした、厳選セットだけの
// 検証版。段 (鉄板/バランス/勝負) は持たない。
//   三連単12点: 対の3ケース配分は条件付き (2026-12-19 ユーザー指示
//     「今日のからお願い」: 目安1位と2位の差5%以内は4/4/4、それ以外は
//     3/4/5。旧形4/4/4固定は shadowTanOrders に影保存)。
//     (1.対の両方が1・2着位置、
//     2.片方が1・2着位置で片方が3着、3.片方のみ1・2着位置で片方着外)。
//     ケース内候補は素PL順列確率降順。
//   三連複4組: 対の片方以上を含む組を素PL組確率降順に上位4組。
// 測定 (厳選保存分787R、theory-set/keirin-gensen-only-meyasu2-20261219):
//   三連単 旧形4/4/4 35.5/86.0 (除79.2)、条件付き配分 36.8/92.8
//   (除86.1、前半36.9/88.6・後半36.8/97.1、穴43R/万15R、
//   theory-set/keirin-meyasu2-explore-20261219、約99形探索で選択バイアス大)、
//   三連複 45.6/80.8 (除79.0)。
// 目安順位の付け方は測定と完全一致させる (pct昇順ソート後に反転するため、
// 同率時はパターン順が逆になる)。sim不可・対が取れない場合は null。
export function buildGensenMeyasu2(riders, sim) {
  if (!sim || !Array.isArray(sim.pct) || sim.pct.length < 2) return null;
  const PAT = ['A', 'B', 'C', 'D', 'E'];
  const order = sim.pct.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]).reverse();
  const pattern = PAT[order[1][1]];
  const pair = (sim['fin' + pattern] || []).slice(0, 2);
  if (pair.length !== 2) return null;
  const ctx = pmContext(riders);
  if (!ctx) return null;
  const { scored, p3 } = ctx;
  const nums = scored.map((r) => r.num);
  if (!pair.every((n) => nums.includes(n))) return null;
  const [x, y] = pair;
  const others = nums.filter((n) => n !== x && n !== y);
  const c1 = [], c2 = [], c3 = [];
  for (const t of others) {
    c1.push([x, y, t], [y, x, t]);
    c2.push([x, t, y], [y, t, x], [t, x, y], [t, y, x]);
    for (const u of others) if (u !== t) c3.push([x, t, u], [y, t, u], [t, x, u], [t, y, u]);
  }
  const rank = (arr) => [...new Map(arr.map((o) => [o.join('→'), o])).values()]
    .sort((a, b) => p3(b[0], b[1], b[2]) - p3(a[0], a[1], a[2]))
    .map((o) => o.join('→'));
  const cases = [rank(c1), rank(c2), rank(c3)];
  const pctDiff = order[0][0] - order[1][0];
  const alloc = pctDiff <= 5 ? [4, 4, 4] : [3, 4, 5];
  const build12 = (q) => { const o = []; q.forEach((k, i) => o.push(...cases[i].slice(0, k))); return o; };
  const tanOrders = build12(alloc);
  const shadowTanOrders = build12([4, 4, 4]);
  if (tanOrders.length !== 12 || new Set(tanOrders).size !== 12) return null;
  if (shadowTanOrders.length !== 12 || new Set(shadowTanOrders).size !== 12) return null;
  const pSet = (s) => {
    const [a, b, c] = s;
    return p3(a, b, c) + p3(a, c, b) + p3(b, a, c) + p3(b, c, a) + p3(c, a, b) + p3(c, b, a);
  };
  const sortedNums = [...nums].sort((a, b) => a - b);
  const sets = [];
  for (let i = 0; i < sortedNums.length; i++)
    for (let j = i + 1; j < sortedNums.length; j++)
      for (let k = j + 1; k < sortedNums.length; k++) {
        const s = [sortedNums[i], sortedNums[j], sortedNums[k]];
        if (s.filter((v) => v === x || v === y).length >= 1) sets.push(s);
      }
  sets.sort((a, b) => pSet(b) - pSet(a));
  const fukuSets = sets.slice(0, 4).map((s) => [...s].sort((a, b) => a - b).join('-'));
  if (fukuSets.length !== 4 || new Set(fukuSets).size !== 4) return null;
  return { pattern, pair, fukuSets, tanOrders, shadowTanOrders, alloc, pctDiff };
}

// 厳選（目安2位）版 9車立て差し替え (2026-12-23 ユーザー指示
// 「今日のから入れるが、9車のみ」): 9車立てで目安1位−2位差が5%超の
// レースだけ、三連単12点の素PL最弱4点を目安1位パターンのgoal1・2着対を
// 1・2着位置に置く順列 (素PL順、既存分を除く新規) で差し替える。
// 測定 (theory-set/keirin-meyasu2-9car-20261223、後付け再構成1,154R
// うち9車99R・差>5は75R): 全体36.8/86.2(除81.6)→37.3/88.4(除83.8)、
// 前半37.1/101.5→37.6/103.5、後半36.6/70.9→37.1/73.3、
// 9車のみ27.3/159.8(除106.2)→33.3/185.1(除131.5)。65形探索・
// 9車99Rで選択バイアス大。7車に同じ条件は的中上・回収下
// (全体38.0/82.1、7車37.4/78.3→38.7/73.5) で入れない。
// 旧形は影保存し週次別集計⑯で判定。点数12点不変。
export function meyasu2NineCarSwap(orders, riders, sim) {
  if (!Array.isArray(orders) || orders.length !== 12) return null;
  if (!Array.isArray(riders) || riders.length !== 9) return null;
  if (!sim || !Array.isArray(sim.pct) || sim.pct.length < 2) return null;
  const PAT = ['A', 'B', 'C', 'D', 'E'];
  const order = sim.pct.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]).reverse();
  const pctDiff = order[0][0] - order[1][0];
  if (pctDiff <= 5) return null;
  const pattern = PAT[order[0][1]];
  const pair = (sim['goal' + pattern] || []).slice(0, 2);
  if (pair.length !== 2) return null;
  const ctx = pmContext(riders);
  if (!ctx) return null;
  const { p3 } = ctx;
  const riderNums = new Set(riders.map((r) => r.num));
  if (pair.some((n) => !riderNums.has(n))) return null;
  const [x, y] = pair;
  const candOrders = [];
  for (const t of riders.map((r) => r.num)) {
    if (t === x || t === y) continue;
    candOrders.push([x, y, t], [y, x, t]);
  }
  const cands = [...new Map(candOrders.map((o) => [o.join('→'), o])).values()]
    .sort((a, b) => p3(b[0], b[1], b[2]) - p3(a[0], a[1], a[2]))
    .map((o) => o.join('→'))
    .filter((key) => !orders.includes(key));
  const scored = orders
    .map((key) => {
      const o = String(key).split('→').map(Number);
      return [key, p3(o[0], o[1], o[2]) || 0];
    })
    .sort((a, b) => a[1] - b[1]);
  const drop = new Set(scored.slice(0, Math.min(4, cands.length)).map((entry) => entry[0]));
  const picks = orders.filter((key) => !drop.has(key));
  for (const c of cands) {
    if (picks.length >= 12) break;
    picks.push(c);
  }
  if (picks.length !== 12 || new Set(picks).size !== 12) return null;
  const baseKeys = new Set(orders), pickKeys = new Set(picks);
  return {
    picks, pattern, pair, pctDiff,
    removed: orders.filter((key) => !pickKeys.has(key)),
    added: picks.filter((key) => !baseKeys.has(key)),
  };
}

// 厳選セット三連複の絡め方変更 (2026-12-24 ユーザー指示「複だけ今日の
// から入れる」): 三連単は全版変更なし、複4点だけ作り替える。測定
// (theory-set/keirin-gensen-karamekata-20261224、後付け再構成1,172R、
// 114形探索で選択バイアス大):
//   本線複「現在tan組からPL組上位4」42.7/73.7(除71.8)→46.2/76.4(除74.8)
//   目安2位版複「現在tan組からPL組上位4」45.2/76.1(除74.9)→47.3/83.0(除80.6)
//   理屈版複「対軸両方(R1+R2+相手)」42.7/73.7(除71.8)→45.6/79.7(除74.1)
// 定義は測定スクリプトと完全一致: 素PL組確率 (selKey=得点+脚質pt×0.5、
// exp(0.72z) の順列確率6並びの和) 降順、同点は候補生成順の安定ソート。
// 候補が4組に足りない場合は全組の素PL上位で補充し4点を守る (測定の
// topFuku と同じ)。旧複は影保存し週次別集計⑰で判定。
function fukuPlContext(riders) {
  const ctx = pmContext(riders);
  if (!ctx) return null;
  const { scored, p3, prob } = ctx;
  const pSet = (s) => {
    const [a, b, c] = s;
    return p3(a, b, c) + p3(a, c, b) + p3(b, a, c) + p3(b, c, a) + p3(c, a, b) + p3(c, b, a);
  };
  const nums = scored.map((r) => r.num);
  const sortedNums = [...nums].sort((a, b) => a - b);
  const allSets = [];
  for (let i = 0; i < sortedNums.length; i++)
    for (let j = i + 1; j < sortedNums.length; j++)
      for (let k = j + 1; k < sortedNums.length; k++)
        allSets.push([sortedNums[i], sortedNums[j], sortedNums[k]]);
  const topFuku4 = (sets) => {
    const combo = (s) => [...s].sort((a, b) => a - b).join('-');
    const uniq = [...new Map(sets.map((s) => [combo(s), [...s].sort((a, b) => a - b)])).values()];
    uniq.sort((x, y) => pSet(y) - pSet(x));
    const out = uniq.slice(0, 4).map(combo);
    if (out.length < 4) {
      const fill = [...allSets].sort((x, y) => pSet(y) - pSet(x)).map(combo);
      for (const s of fill) { if (out.length >= 4) break; if (!out.includes(s)) out.push(s); }
    }
    return out.length === 4 && new Set(out).size === 4 ? out : null;
  };
  return { nums, prob, allSets, topFuku4 };
}

// 本線・目安2位版複: 現行単12点に含まれる組 (重複除く、出現順) から
// 素PL組確率上位4組。
export function fukuFromTanSetsTop4(orders, riders) {
  if (!Array.isArray(orders) || orders.length !== 12) return null;
  const ctx = fukuPlContext(riders);
  if (!ctx) return null;
  const combo = (o) => String(o).replace(/→/g, '-').split('-').map(Number)
    .sort((a, b) => a - b).join('-');
  const sets = [...new Set(orders.map(combo))].map((s) => s.split('-').map(Number));
  if (sets.some((s) => s.length !== 3)) return null;
  // 欠車で riders から消えた車を含む組は素PL組確率0として最下位になる
  // (測定の plCtx と同じ扱い)。
  return ctx.topFuku4(sets);
}

// 理屈版複: 理屈版単12点への出現回数順 (同点は素PL勝率降順) の上位2車
// R1・R2 を全点に含める組から素PL組確率上位4組。
export function rikutsuFukuPairAxis(orders, riders) {
  if (!Array.isArray(orders) || orders.length !== 12) return null;
  const ctx = fukuPlContext(riders);
  if (!ctx) return null;
  const parseO = (o) => String(o).replace(/→/g, '-').split('-').map(Number);
  const freq = new Map(ctx.nums.map((n) => [n, 0]));
  for (const o of orders) for (const n of parseO(o)) freq.set(n, (freq.get(n) || 0) + 1);
  const R = [...ctx.nums].sort((a, b) =>
    (freq.get(b) - freq.get(a)) || (ctx.prob.get(b) - ctx.prob.get(a)));
  const axis = [R[0], R[1]];
  const sets = ctx.allSets.filter((s) => s.includes(axis[0]) && s.includes(axis[1]));
  const fukuSets = ctx.topFuku4(sets);
  return fukuSets ? { fukuSets, axis } : null;
}

// 脚質＝性格の上がる形3つ (2026-12-25 ユーザー指示「上がる形を次の
// 生成から入れる」、確認済み範囲は下記3形のみ)。測定
// (theory-set/keirin-style-personality-20261225、後付け再構成1,262R、
// 198形探索で選択バイアス大、厳密ゲート通過):
//   本線単 差替1 逃揺れ幅gamma0.4: 38.4/80.2(除78.3)→39.2/81.8(除79.9)
//   本線複 差し度beta0.2:         46.7/77.3(除75.9)→47.2/79.9
//   理屈版複 逃寄せbeta0.20:      46.1/79.9(除74.7)→46.4/82.1
// 厳選（目安2位）版は変更なし。単12点・複4点不変。定義・候補生成順・
// 同点時の安定ソートは測定スクリプト (plCtx / tanSwap / fukuReselect)
// と完全一致させる:
//   素PL: selKey=得点+脚質pt(逃5/両3/追1)×0.5、ex=exp(0.72z) 正規化。
//   逃揺れ幅: 脚質「逃」の ex を pow 0.6 (=1-0.4) に平らにする。
//   差し度: log += 0.2×(差し決まり手割合-0.25)。
//   逃寄せ: 脚質「逃」の log += 0.20。
//   本線単: 素PL最弱1点を落とし、補正PL最良の未収録順列1点を入れる。
//   本線複: 差し替え前の本線単12点の組 (重複除く出現順) から補正組確率
//     上位4組。候補4組未満は全組の素PL上位で補充。
//   理屈版複: 理屈版単の出現回数上位2車 (同点は素PL勝率降順) を全点に
//     含める組から補正組確率上位4組。補充は本線複と同じ。
// 旧形は影保存し週次別集計⑱で判定する。
function stylePlContext(riders, kind) {
  const list = (riders || []).filter((r) => r && typeof r.num === 'number' && typeof r.tokuten === 'number');
  if (list.length < 3) return null;
  const key = (r) => r.tokuten + (PM_STYLE_PT[r.style] ?? 0) * 0.5;
  const ks = list.map(key);
  const mean = ks.reduce((a, x) => a + x, 0) / ks.length;
  const sd = Math.sqrt(ks.reduce((a, x) => a + (x - mean) ** 2, 0) / ks.length) || 1;
  const sashiShare = (r) => {
    const t = (r.nige || 0) + (r.makuri || 0) + (r.sashi || 0) + (r.mark || 0);
    return t ? (r.sashi || 0) / t : 0;
  };
  const ex = list.map((r) => {
    let e = Math.exp(PM_BETA * (key(r) - mean) / sd);
    if (kind === 'nigeVar04' && r.style === '逃') e = Math.pow(e, 0.6);
    else if (kind === 'sashi02') e *= Math.exp(0.2 * (sashiShare(r) - 0.25));
    else if (kind === 'nigeBoost02' && r.style === '逃') e *= Math.exp(0.20);
    return e;
  });
  const tot = ex.reduce((a, x) => a + x, 0);
  const prob = new Map(list.map((r, i) => [r.num, ex[i] / tot]));
  const p3 = (a, b, c) => {
    const pa = prob.get(a), pb = prob.get(b), pc = prob.get(c);
    if (pa == null || pb == null || pc == null) return 0;
    return pa * (pb / (1 - pa)) * (pc / (1 - pa - pb));
  };
  const pSet = (s) => {
    const [a, b, c] = s;
    return p3(a, b, c) + p3(a, c, b) + p3(b, a, c) + p3(b, c, a) + p3(c, a, b) + p3(c, b, a);
  };
  return { list, nums: list.map((r) => r.num), prob, p3, pSet };
}
const styleParseO = (o) => String(o).replace(/→/g, '-').split('-').map(Number);
const styleCombo = (s) => [...s].sort((a, b) => a - b).join('-');
function styleTopFuku4(sets, adjCtx, plainCtx) {
  const uniq = [...new Map(sets.map((s) => [styleCombo(s), [...s].sort((a, b) => a - b)])).values()];
  uniq.sort((x, y) => adjCtx.pSet(y) - adjCtx.pSet(x));
  const out = uniq.slice(0, 4).map(styleCombo);
  if (out.length < 4) {
    const nums = plainCtx.nums;
    const all = [];
    for (let i = 0; i < nums.length; i++)
      for (let j = i + 1; j < nums.length; j++)
        for (let k = j + 1; k < nums.length; k++) all.push([nums[i], nums[j], nums[k]]);
    all.sort((x, y) => plainCtx.pSet(y) - plainCtx.pSet(x));
    for (const s of all.map(styleCombo)) { if (out.length >= 4) break; if (!out.includes(s)) out.push(s); }
  }
  return out.length === 4 && new Set(out).size === 4 ? out : null;
}

// 本線単: 素PL最弱1点 → 逃揺れ幅gamma0.4補正PL最良の未収録順列。
export function styleMainTanSwap1(orders, riders) {
  if (!Array.isArray(orders) || orders.length !== 12) return null;
  const plain = stylePlContext(riders, null);
  const adj = stylePlContext(riders, 'nigeVar04');
  if (!plain || !adj) return null;
  const ranked = [...orders].sort((x, y) => {
    const a = styleParseO(x), b = styleParseO(y);
    return plain.p3(a[0], a[1], a[2]) - plain.p3(b[0], b[1], b[2]);
  });
  const keep = ranked.slice(1);
  const cand = [];
  for (const a of adj.nums) for (const b of adj.nums) if (b !== a)
    for (const c of adj.nums) if (c !== a && c !== b) cand.push([a, b, c]);
  cand.sort((x, y) => adj.p3(y[0], y[1], y[2]) - adj.p3(x[0], x[1], x[2]));
  const added = cand.map((o) => o.join('→')).filter((o) => !keep.includes(o)).slice(0, 1);
  const picks = [...keep, ...added];
  if (picks.length !== 12 || new Set(picks).size !== 12) return null;
  return { picks, removed: [ranked[0]], added };
}

// 本線複: 差し替え前の本線単12点の組から差し度beta0.2補正組確率上位4組。
export function styleMainFukuSashi(orders, riders) {
  if (!Array.isArray(orders) || orders.length !== 12) return null;
  const plain = stylePlContext(riders, null);
  const adj = stylePlContext(riders, 'sashi02');
  if (!plain || !adj) return null;
  const sets = [...new Set(orders.map((o) => styleCombo(styleParseO(o))))]
    .map((s) => s.split('-').map(Number));
  if (sets.some((s) => s.length !== 3)) return null;
  return styleTopFuku4(sets, adj, plain);
}

// 理屈版複: 対軸両方の候補組から逃寄せbeta0.20補正組確率上位4組。
export function styleRikutsuFukuNige(orders, riders) {
  if (!Array.isArray(orders) || orders.length !== 12) return null;
  const plain = stylePlContext(riders, null);
  const adj = stylePlContext(riders, 'nigeBoost02');
  if (!plain || !adj) return null;
  const freq = new Map();
  for (const o of orders) for (const n of styleParseO(o)) freq.set(n, (freq.get(n) || 0) + 1);
  const axis = [...freq].sort((a, b) =>
    (b[1] - a[1]) || (plain.prob.get(b[0]) - plain.prob.get(a[0]))).slice(0, 2).map((x) => x[0]);
  if (axis.length !== 2) return null;
  const sets = plain.nums.filter((n) => !axis.includes(n)).map((n) => [...axis, n]);
  const fukuSets = styleTopFuku4(sets, adj, plain);
  return fukuSets ? { fukuSets, axis } : null;
}

// パターン組保証の上がる形2つ (2026-12-27 ユーザー指示「上がる形を
// 次の生成から入れる」、確認済み範囲は下記2形のみ。理屈版複の形は
// 提示していないので入れない)。測定
// (theory-set/keirin-gensen-rough-teisetsu-20261227、後付け再構成
// 1,276R、549形探索で選択バイアス大、厳密ゲート通過):
//   厳選（目安2位）版単 常時 パターン組の最良順列1点保証差替:
//     37.1/83.4(除79.2)→38.3/86.4(除84.4)、万車券的中22→24R
//   本線複 常時 パターン組差替2:
//     47.4/80.3(除78.8)→48.9/82.8(除81.1)、万車券帯の複的中51→55R
// 定義は測定スクリプト (candLists の patTopBestPerm / f_patTop と
// swapTan / swapFuku) と完全一致させる:
//   パターンは目安%降順 (同点はA〜E順の安定ソート)、ゴール上位3車が
//   そろっているパターンだけ使う。各パターンの上位3車 (top) の組に
//   ついて素PL最良の並びを1点ずつ候補にし、候補全体を素PL順列確率
//   降順に並べる (単)。複はパターン上位3車の組そのものを素PL組確率
//   降順に並べる。差し替えは未収録候補の上位k点を入れ、土台の素PL
//   最弱k点を落とす (残りは元の順序のまま、追加分は末尾)。
//   素PLは selKey=得点+脚質pt(逃5/両3/追1)×0.5、exp(0.72z) 正規化。
// 単12点・複4点不変。旧形は影保存し週次別集計⑲で判定する。
function patternTopSets(riders, sim) {
  if (!sim || !Array.isArray(sim.pct)) return null;
  const plain = stylePlContext(riders, null);
  if (!plain) return null;
  const pats = ['A', 'B', 'C', 'D', 'E'].map((k, i) => ({
    k, pct: sim.pct[i],
    top: (sim['top' + k] || []).slice(0, 3),
    goal: (sim['goal' + k] || []).slice(0, 3),
  })).filter((p) => p.goal.length === 3);
  const byPct = [...pats].sort((a, b) => b.pct - a.pct);
  const tops = byPct.filter((p) => p.top.length === 3 &&
    p.top.every((n) => plain.prob.has(n))).map((p) => p.top);
  return tops.length ? { plain, tops } : null;
}
const patternPerms = (s) => {
  const [a, b, c] = s;
  return [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]];
};

// パターン組の最良順列をk点差替 (候補・省く側は測定定義どおり)。
function patternTopBestPermSwapK(orders, riders, sim, k) {
  if (!Array.isArray(orders) || orders.length !== 12) return null;
  const ctx = patternTopSets(riders, sim);
  if (!ctx) return null;
  const { plain, tops } = ctx;
  const bestPerms = tops.map((top) => patternPerms(top)
    .sort((x, y) => plain.p3(y[0], y[1], y[2]) - plain.p3(x[0], x[1], x[2]))[0]);
  const cands = [...new Map(bestPerms.map((o) => [o.join('→'), o])).values()]
    .sort((x, y) => plain.p3(y[0], y[1], y[2]) - plain.p3(x[0], x[1], x[2]))
    .map((o) => o.join('→'));
  const added = cands.filter((c) => !orders.includes(c)).slice(0, k);
  if (!added.length) return { picks: [...orders], removed: [], added: [] };
  const scored = orders.map((key) => {
    const o = styleParseO(key);
    return { key, p: plain.p3(o[0], o[1], o[2]) };
  }).sort((a, b) => a.p - b.p);
  const drop = new Set(scored.slice(0, added.length).map((x) => x.key));
  const picks = [...orders.filter((x) => !drop.has(x)), ...added];
  if (picks.length !== 12 || new Set(picks).size !== 12) return null;
  return { picks, removed: [...drop], added };
}

// 厳選（目安2位）版単: パターン組の最良順列を1点保証差替。
export function patternTopBestPermSwap1(orders, riders, sim) {
  return patternTopBestPermSwapK(orders, riders, sim, 1);
}

// 本線単 均衡指数<2パターン差替2 (2026-12-28 ユーザー指示「本線単の
// 均衡<2パターン差替2を次の生成から入れる」)。測定
// (theory-set/keirin-pattern-expand-20261228、後付け再構成1,276R、
// 627形探索で選択バイアス大、厳密ゲート通過): 均衡指数<2の957Rだけ
// パターン最良順列・素PL最弱省き差替2で 39.2/81.3(除79.4)→
// 40.7/84.4(除82.5)、万車券的中17→19R。土台は脚質差替後の本線単。
// 条件判定 (均衡指数) は odds-lib 側。単12点不変、旧形は影保存し
// 週次別集計㉑で判定する。
export function patternMainTanSwap2(orders, riders, sim) {
  return patternTopBestPermSwapK(orders, riders, sim, 2);
}

// 本線単 軸1・2着位置差替 (2026-12-29 ユーザー指示「本線単に軸1・2着
// 位置差替を次の生成から入れる」)。測定
// (theory-set/keirin-tokuten-axis-gensen-20261229、凍結1,535R、
// 約55形探索で選択バイアスあり、厳密ゲート通過): 軸=競走得点1位
// (欠車除外、同点は車番小さい方) が1・2着位置に無い点を外し、軸が
// 1・2着位置にある全順列を素PL上位順に並べて既存keep点と重複しない
// ものから補って12点にする (平均差替1.84点) で
// 33.6/67.3(除66.1)→35.0/71.3(除69.6)。明日の構成 (本線単パターン
// 差替2入り) を12/28に当てた上でも 30.6/50.6→34.3/58.2 (108R)。
// 定義は測定スクリプト mainAxisSwap12T と完全一致させる:
//   対象選手 = 欠車でなく競走得点が数値の選手 (5人未満は不適用)。
//   素PL: selKey=得点+脚質pt(逃5/両3/追1)×0.5、母標準偏差で標準化
//     して exp(0.72z) 正規化、順列確率 pw[a]*(pw[b]/(1-pw[a]))*
//     (pw[c]/(1-pw[a]-pw[b]))。
//   候補順列は車番昇順の permutations 順に生成し素PL降順の安定
//     ソート (同率は生成順)。keep点は元の順序のまま、補充点は末尾。
// 土台は本線単パターン差替2適用後の本線単 (odds-lib 側で順序保証)。
// 単12点不変、旧形は影保存し週次別集計㉓で判定する。
export function axisMainTanSwap12(orders, riders, scratchedNums = []) {
  if (!Array.isArray(orders) || orders.length !== 12) return null;
  if (new Set(orders).size !== 12) return null;
  const scratched = new Set(scratchedNums || []);
  const list = (riders || []).filter((r) => r && typeof r.num === 'number' &&
    typeof r.tokuten === 'number' && Number.isFinite(r.tokuten) &&
    !scratched.has(r.num));
  if (list.length < 5) return null;
  const plain = stylePlContext(list, null);
  if (!plain) return null;
  const axis = [...list].sort((a, b) =>
    (b.tokuten - a.tokuten) || (a.num - b.num))[0].num;
  const nums = list.map((r) => r.num).sort((a, b) => a - b);
  const axis12 = [];
  for (const a of nums) for (const b of nums) if (b !== a)
    for (const c of nums) if (c !== a && c !== b) {
      if (a === axis || b === axis) axis12.push([a, b, c]);
    }
  // JS の Array.prototype.sort は安定ソート — 同率は生成順を保つ
  axis12.sort((x, y) => plain.p3(y[0], y[1], y[2]) - plain.p3(x[0], x[1], x[2]));
  const keep = orders.filter((key) => {
    const o = styleParseO(key);
    return o[0] === axis || o[1] === axis;
  });
  const picks = [...keep];
  for (const o of axis12) {
    if (picks.length >= 12) break;
    const key = o.join('→');
    if (!keep.includes(key)) picks.push(key);
  }
  if (picks.length !== 12 || new Set(picks).size !== 12) return null;
  const baseKeys = new Set(orders), pickKeys = new Set(picks);
  return {
    picks, axis,
    removed: orders.filter((key) => !pickKeys.has(key)),
    added: picks.filter((key) => !baseKeys.has(key)),
  };
}

// 本線複: パターン上位3車の組を2組保証差替。
export function patternTopFukuSwap2(fukuSets, riders, sim) {
  if (!Array.isArray(fukuSets) || fukuSets.length !== 4) return null;
  const ctx = patternTopSets(riders, sim);
  if (!ctx) return null;
  const { plain, tops } = ctx;
  const base = fukuSets.map((s) => styleCombo(styleParseO(s)));
  if (new Set(base).size !== 4) return null;
  const cands = [...new Map(tops.map((s) => [styleCombo(s), [...s].sort((a, b) => a - b)])).values()]
    .sort((x, y) => plain.pSet(y) - plain.pSet(x))
    .map((s) => styleCombo(s));
  const added = cands.filter((c) => !base.includes(c)).slice(0, 2);
  if (!added.length) return { fukuSets: base, removed: [], added: [] };
  const scored = base.map((key) => ({ key, p: plain.pSet(styleParseO(key)) }))
    .sort((a, b) => a.p - b.p);
  const drop = new Set(scored.slice(0, added.length).map((x) => x.key));
  const out = [...base.filter((x) => !drop.has(x)), ...added];
  if (out.length !== 4 || new Set(out).size !== 4) return null;
  return { fukuSets: out, removed: [...drop], added };
}

// 薄め差し替え2形 (2026-12-27 ユーザー指示「明日から適用」)。
// 測定 (theory-set/keirin-gensen-thin-return-20261227、後付け再構成
// 1,276R、3,024形探索で選択バイアス非常に大、厳密ゲート通過):
//   理屈版単 常時 lowPatThin 省=lowSup 差替2:
//     40.9/79.6(除77.7)→41.5/87.3(除85.1)、万車券的中14→19R
//   厳選（目安2位）版複 上位2計>=60 lowPatTop 省=lowSup 差替1:
//     47.7/83.3(除81.1)→49.0/88.8(除86.6)、万車券帯複的中59→62R
// 定義は測定スクリプトと完全一致させる:
//   目安順位は pct 昇順ソート後に反転して付ける (同点時の順序も測定
//   どおり)。支持順位 = ゴール対を両方含むパターンの最高目安順位
//   (無ければ9)。省く側 lowSup = 支持順位が低い点を優先し、同順位は
//   素PL確率が低い順。理屈版単の候補 lowPatThin = 全順列を素PL確率
//   降順に並べ13位以下 (slice(12)) で、目安3〜5位パターンのゴール対を
//   両方含む順列。厳選版複の候補 lowPatTop = 目安3〜5位パターンの
//   上位3車の組 (目安順位順・重複除去)。条件の上位2計 = 目安1位%+
//   2位%。素PLは selKey=得点+脚質pt(逃5/両3/追1)×0.5、exp(0.72z)。
// 単12点・複4点不変。旧形は影保存し週次別集計⑳で判定する。
function thinReturnContext(riders, sim) {
  if (!sim || !Array.isArray(sim.pct) || sim.pct.length < 5) return null;
  const plain = stylePlContext(riders, null);
  if (!plain) return null;
  const order = sim.pct.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]).reverse();
  const pats = ['A', 'B', 'C', 'D', 'E'].map((k, i) => ({
    k, pct: sim.pct[i],
    top: (sim['top' + k] || []).slice(0, 3),
    goal: (sim['goal' + k] || []).slice(0, 3),
    goalPair: (sim['goal' + k] || []).slice(0, 2),
    rank: order.findIndex((o) => o[1] === i) + 1,
  })).filter((p) => p.goal.length === 3);
  if (!pats.length) return null;
  const byRank = [...pats].sort((a, b) => a.rank - b.rank);
  const supportRank = (pick) => {
    const s = styleParseO(pick);
    const sup = pats.filter((p) => p.goalPair.every((n) => s.includes(n)));
    return sup.length ? Math.min(...sup.map((p) => p.rank)) : 9;
  };
  return { plain, pats, byRank, supportRank };
}

// 理屈版単: 目安3〜5位ゴール対を含む薄め順列2点を、支持の薄い点と差替。
export function thinRikutsuTanSwap2(orders, riders, sim) {
  if (!Array.isArray(orders) || orders.length !== 12) return null;
  const ctx = thinReturnContext(riders, sim);
  if (!ctx) return null;
  const { plain, byRank, supportRank } = ctx;
  const nums = (riders || []).map((x) => x.num);
  const all = [];
  for (const a of nums) for (const b of nums) if (b !== a)
    for (const c of nums) if (c !== a && c !== b)
      all.push({ o: [a, b, c], p: plain.p3(a, b, c) });
  all.sort((x, y) => y.p - x.p);
  const pairs = byRank.slice(2).map((p) => p.goalPair);
  const cands = all.slice(12)
    .filter((x) => pairs.some((g) => g.every((n) => x.o.includes(n))))
    .map((x) => x.o.join('→'));
  const added = cands.filter((c) => !orders.includes(c)).slice(0, 2);
  if (!added.length) return { picks: [...orders], removed: [], added: [] };
  const scored = orders.map((key) => {
    const o = styleParseO(key);
    return { key, p: plain.p3(o[0], o[1], o[2]), sr: supportRank(key) };
  }).sort((a, b) => (b.sr - a.sr) || (a.p - b.p));
  const drop = new Set(scored.slice(0, added.length).map((x) => x.key));
  const picks = [...orders.filter((x) => !drop.has(x)), ...added];
  if (picks.length !== 12 || new Set(picks).size !== 12) return null;
  return { picks, removed: [...drop], added };
}

// 厳選（目安2位）版複: 上位2計>=60のとき、目安3〜5位パターン組1組を
// 支持の薄い組と差替。条件を満たさない場合は condition:false で返す。
export function thinMeyasu2FukuSwap1(fukuSets, riders, sim) {
  if (!Array.isArray(fukuSets) || fukuSets.length !== 4) return null;
  const ctx = thinReturnContext(riders, sim);
  if (!ctx) return null;
  const { plain, byRank, supportRank } = ctx;
  const base = fukuSets.map((s) => styleCombo(styleParseO(s)));
  if (new Set(base).size !== 4) return null;
  const pcts = byRank.map((p) => p.pct);
  const top2 = pcts.length >= 2 ? pcts[0] + pcts[1] : null;
  if (top2 == null || top2 < 60)
    return { fukuSets: base, removed: [], added: [], condition: false, top2 };
  const cands = [...new Set(byRank.slice(2)
    .filter((p) => p.top.length === 3).map((p) => styleCombo(p.top)))];
  const added = cands.filter((c) => !base.includes(c)).slice(0, 1);
  if (!added.length)
    return { fukuSets: base, removed: [], added: [], condition: true, top2 };
  const scored = base.map((key) => ({
    key, p: plain.pSet(styleParseO(key)), sr: supportRank(key),
  })).sort((a, b) => (b.sr - a.sr) || (a.p - b.p));
  const drop = new Set(scored.slice(0, added.length).map((x) => x.key));
  const out = [...base.filter((x) => !drop.has(x)), ...added];
  if (out.length !== 4 || new Set(out).size !== 4) return null;
  return { fukuSets: out, removed: [...drop], added, condition: true, top2 };
}

// 厳選（目安2位）版単 番手1着差替2 (2026-12-29 ユーザー指示
// 「いれる今から」)。測定 (theory-set/keirin-sim-deviation-20261229、
// 厳選版導入後499R、約51形探索で選択バイアスあり、厳密ゲート通過):
// 展開想定は先頭逃げ切りを過大評価し番手差しが薄いため、厳選版単の
// 素PL最弱2点を、番手 (並び各ライン2番手) が1着位置にある全順列の
// 素PL上位2点 (既存分を除く新規) と差し替える:
//   37.5/67.8(除63.5)→38.7/69.9(除65.6)、前半36.5/74.6→37.8/76.9、
//   後半38.4/61.1→39.6/62.9 (レポート記載の全体回収71.5は再現時に
//   69.9で、両半分・最大除きは一致。71.5は差替1の値)。
// 土台は最終日切替適用後の厳選版単 (測定が公開買い目基準のため)。
// 単12点不変、旧形は影保存し週次別集計㉔で判定する。
export function meyasu2BanteTanSwap2(orders, riders, lineup) {
  if (!Array.isArray(orders) || orders.length !== 12) return null;
  if (new Set(orders).size !== 12) return null;
  if (!Array.isArray(lineup) || !lineup.length) return null;
  const plain = stylePlContext(riders, null);
  if (!plain) return null;
  const bante = new Set(lineup.filter((g) => Array.isArray(g) && g.length >= 2).map((g) => g[1]));
  if (!bante.size) return null;
  const nums = (riders || []).map((x) => x.num);
  const all = [];
  for (const a of nums) if (bante.has(a))
    for (const b of nums) if (b !== a)
      for (const c of nums) if (c !== a && c !== b)
        all.push({ o: [a, b, c], p: plain.p3(a, b, c) });
  all.sort((x, y) => y.p - x.p);
  const added = all.map((x) => x.o.join('→')).filter((c) => !orders.includes(c)).slice(0, 2);
  if (!added.length) return { picks: [...orders], removed: [], added: [] };
  const scored = orders.map((key) => {
    const o = styleParseO(key);
    return { key, p: plain.p3(o[0], o[1], o[2]) };
  }).sort((a, b) => a.p - b.p);
  const drop = new Set(scored.slice(0, added.length).map((x) => x.key));
  const picks = [...orders.filter((x) => !drop.has(x)), ...added];
  if (picks.length !== 12 || new Set(picks).size !== 12) return null;
  return { picks, removed: [...drop], added };
}

// 先頭→番手差替4形 (2026-12-29 ユーザー指示。単12点・複4点不変)。
// 測定 (theory-set/keirin-line-decision-20261229、45形探索で選択
// バイアスあり、厳密ゲート通過。土台は時期ごとに変わった歴史的
// 買い目):
//   本線単 先頭→番手順列 差替2: 1,541R 33.7/67.9→39.1/75.1
//   厳選（目安2位）版単 同差替2: 499R 37.5/67.8→42.1/77.4
//   理屈版単 同差替2: 503R 42.7/70.7→44.5/80.3
//   本線複 3人同線組 差替1: 1,541R 43.4/74.7→46.9/79.3
// 重なり整理 (499R厳選版単): 番手1着差替のみ38.7/69.9、先頭→番手
// のみ42.1/77.4、重ねは回収下 (番手→先頭→番手43.3/72.5、先頭→
// 番手→番手40.1/61.8)。よって厳選版単は二重差替にせず、odds-lib
// 側で番手差替前の形を土台にして先頭→番手形が番手形を置き換える。
// 定義は測定スクリプト measure.py の swap と完全一致させる:
//   素PL: selKey=得点+脚質pt(逃5/両3/追1)×0.5、母標準偏差で標準化
//     して w=exp(0.72z)。順列確率 perm_p・組確率 trio_p は w の
//     逐次抽出 (材料に無い車は w=0.01)。
//   単: 候補は車番昇順の全順列のうち各ライン L[0]→L[1]→x の形を
//     素PL順列確率降順 (同率は生成順の安定ソート) に並べ、既存分を
//     除く。省く側は1-2着が同線でない既存点の素PL最弱2点。差し替え
//     は省く点の位置に候補をそのまま入れる (末尾へ移さない)。
//   複: 候補は車番昇順の全組のうち3人同線組を素PL組確率降順に
//     並べ、既存分を除く。省く側は同線ペアを含まない既存組の素PL
//     組確率最弱1組。位置は単と同じくその場で差し替える。
//   同線判定は並びの2人以上のラインだけ (単騎は同線にならない)。
// 旧形は odds-lib 側で影保存し週次別集計㉕で判定する。
function lineDecisionContext(riders, lineup) {
  if (!Array.isArray(lineup) || !lineup.length) return null;
  const lines = lineup.filter((g) => Array.isArray(g) && g.length >= 2);
  if (!lines.length) return null;
  const list = (riders || []).filter((r) => r && typeof r.num === 'number' &&
    typeof r.tokuten === 'number' && Number.isFinite(r.tokuten));
  if (list.length < 3) return null;
  const key = (r) => r.tokuten + (PM_STYLE_PT[r.style] ?? 0) * 0.5;
  const ks = list.map(key);
  const mean = ks.reduce((a, x) => a + x, 0) / ks.length;
  const sd = Math.sqrt(ks.reduce((a, x) => a + (x - mean) ** 2, 0) / ks.length) || 1;
  const w = new Map(list.map((r) => [r.num, Math.exp(PM_BETA * (key(r) - mean) / sd)]));
  const tot = [...w.values()].reduce((a, x) => a + x, 0);
  const permP = (c) => {
    let q = 1, rem = tot;
    for (const x of c) { const wx = w.get(x) ?? 0.01; q *= wx / rem; rem -= wx; }
    return q;
  };
  const trioP = (c) => patternPerms(c).reduce((a, p) => a + permP(p), 0);
  const lo = new Map();
  lineup.forEach((g, i) => {
    if (!Array.isArray(g)) return;
    for (const x of g) lo.set(x, g.length >= 2 ? i : -x);
  });
  const lineOf = (x) => (lo.has(x) ? lo.get(x) : -999);
  return {
    lines, permP, trioP, lineOf,
    byNum: new Map(list.map((r) => [r.num, r])),
    nums: list.map((r) => r.num).sort((a, b) => a - b),
  };
}

// 単: 1-2着同線でない最弱2点を、先頭→番手順列の素PL上位2点と差替。
export function lineLeaderBanteTanSwap2(orders, riders, lineup) {
  if (!Array.isArray(orders) || orders.length !== 12) return null;
  if (new Set(orders).size !== 12) return null;
  const ctx = lineDecisionContext(riders, lineup);
  if (!ctx) return null;
  const cand = [];
  for (const a of ctx.nums) for (const b of ctx.nums) if (b !== a)
    for (const c of ctx.nums) if (c !== a && c !== b) {
      if (ctx.lines.some((L) => a === L[0] && b === L[1]))
        cand.push({ o: [a, b, c], p: ctx.permP([a, b, c]) });
    }
  cand.sort((x, y) => y.p - x.p);
  const addedAll = cand.map((x) => x.o.join('→')).filter((k) => !orders.includes(k));
  const weak = orders.filter((k) => {
    const o = styleParseO(k);
    return !(ctx.lineOf(o[0]) === ctx.lineOf(o[1]) && ctx.lineOf(o[0]) >= 0);
  }).map((k) => ({ k, p: ctx.permP(styleParseO(k)) }))
    .sort((x, y) => x.p - y.p).map((x) => x.k);
  const n = Math.min(2, weak.length, addedAll.length);
  const removed = weak.slice(0, n), added = addedAll.slice(0, n);
  const picks = [...orders];
  for (let i = 0; i < n; i++) picks[picks.indexOf(removed[i])] = added[i];
  if (picks.length !== 12 || new Set(picks).size !== 12) return null;
  return { picks, removed, added };
}

// 本線複: 同線ペアを含まない最弱1組を、3人同線組の素PL上位1組と差替。
export function lineSame3FukuSwap1(fukuSets, riders, lineup) {
  if (!Array.isArray(fukuSets) || fukuSets.length !== 4) return null;
  const base = fukuSets.map((s) => styleCombo(styleParseO(s)));
  if (new Set(base).size !== 4) return null;
  const ctx = lineDecisionContext(riders, lineup);
  if (!ctx) return null;
  const cand = [];
  const nums = ctx.nums;
  for (let i = 0; i < nums.length; i++)
    for (let j = i + 1; j < nums.length; j++)
      for (let k = j + 1; k < nums.length; k++) {
        const c = [nums[i], nums[j], nums[k]];
        if (ctx.lineOf(c[0]) === ctx.lineOf(c[1]) &&
            ctx.lineOf(c[1]) === ctx.lineOf(c[2]) && ctx.lineOf(c[0]) >= 0)
          cand.push({ c, p: ctx.trioP(c) });
      }
  cand.sort((x, y) => y.p - x.p);
  const addedAll = cand.map((x) => x.c.join('-')).filter((k) => !base.includes(k));
  const weak = base.filter((k) => {
    const o = styleParseO(k);
    return ![[o[0], o[1]], [o[0], o[2]], [o[1], o[2]]]
      .some(([a, b]) => ctx.lineOf(a) === ctx.lineOf(b) && ctx.lineOf(a) >= 0);
  }).map((k) => ({ k, p: ctx.trioP(styleParseO(k)) }))
    .sort((x, y) => x.p - y.p).map((x) => x.k);
  const n = Math.min(1, weak.length, addedAll.length);
  const removed = weak.slice(0, n), added = addedAll.slice(0, n);
  const out = [...base];
  for (let i = 0; i < n; i++) out[out.indexOf(removed[i])] = added[i];
  if (out.length !== 4 || new Set(out).size !== 4) return null;
  return { fukuSets: out, removed, added };
}

// 本線複 先頭+番手組差替1 + 拮抗時若いライン先頭→番手差替1
// (2026-12-29 ユーザー指示「さっきのと合わせて入れて」。無料、
// 単12点・複4点不変)。土台は先頭→番手差替4形 (lineDecision)
// 適用後の形で、測定もその再構成の上に重ねて判定している:
//   本線複 先頭+番手組差替1 (theory-set/keirin-mark-20261229、
//     29+12形探索で選択バイアスあり、厳密ゲート通過):
//     3人同線差替1の上にもう1組、同線ペアを含まない素PL組確率
//     最弱1組を、先頭+番手 (各ラインL[0],L[1]) を両方含む組の
//     素PL組確率上位1組 (既存除く) と差替。
//     1,541Rで 46.9/79.3(除77.9)→49.2/81.9(除80.5)、両半分両方上。
//     dev条件を付けると弱くなるため無条件 (効いているのは
//     マーク/偏差ではなく先頭+番手組そのもの)。
//   拮抗時若いライン先頭→番手差替1
//     (theory-set/keirin-line-age-timing-20261229、112形+対照探索
//     で選択バイアスあり、厳密ゲート通過): 先頭得点上位2ラインの
//     先頭得点差が拮抗し、両先頭の年齢差が5歳以上のとき、
//     1-2着同線でない素PL最弱1点を若いラインの先頭→番手順列
//     (若ラインL[0]→L[1]→x) の素PL上位1点 (既存除く) と差替。
//     本線単は拮抗<5で 39.1/75.1(除73.6)→39.7/77.1(除75.7)
//     (1,541R)、厳選（目安2位）版単は拮抗<3で
//     42.1/77.4→42.7/79.7 (499R)。
// 定義は測定スクリプト (mark measure2.py の cond_fuku_anypair /
// line-age measure.py の make_form young leadmark) と完全一致:
//   素PL・同線判定・省く側・候補順・その場差替は lineDecision と
//   同じ (lineDecisionContext 共通)。拮抗判定の2ラインは
//   2人以上のラインのうち先頭・番手とも材料 (得点) があるもの
//   から先頭得点降順 (同率は並び順の安定ソート) で上位2つ。
//   年齢が取れない場合は条件不成立として従来形。
// 旧形は odds-lib 側で影保存し週次別集計㉖㉗で判定する。

// 本線複: 同線ペアを含まない最弱1組を、先頭+番手を含む組の
// 素PL上位1組と差替。
export function leaderBantePairFukuSwap1(fukuSets, riders, lineup) {
  if (!Array.isArray(fukuSets) || fukuSets.length !== 4) return null;
  const base = fukuSets.map((s) => styleCombo(styleParseO(s)));
  if (new Set(base).size !== 4) return null;
  const ctx = lineDecisionContext(riders, lineup);
  if (!ctx) return null;
  const cand = [];
  const nums = ctx.nums;
  for (let i = 0; i < nums.length; i++)
    for (let j = i + 1; j < nums.length; j++)
      for (let k = j + 1; k < nums.length; k++) {
        const c = [nums[i], nums[j], nums[k]];
        if (ctx.lines.some((L) => c.includes(L[0]) && c.includes(L[1])))
          cand.push({ c, p: ctx.trioP(c) });
      }
  cand.sort((x, y) => y.p - x.p);
  const addedAll = cand.map((x) => x.c.join('-')).filter((k) => !base.includes(k));
  const weak = base.filter((k) => {
    const o = styleParseO(k);
    return ![[o[0], o[1]], [o[0], o[2]], [o[1], o[2]]]
      .some(([a, b]) => ctx.lineOf(a) === ctx.lineOf(b) && ctx.lineOf(a) >= 0);
  }).map((k) => ({ k, p: ctx.trioP(styleParseO(k)) }))
    .sort((x, y) => x.p - y.p).map((x) => x.k);
  const n = Math.min(1, weak.length, addedAll.length);
  const removed = weak.slice(0, n), added = addedAll.slice(0, n);
  const out = [...base];
  for (let i = 0; i < n; i++) out[out.indexOf(removed[i])] = added[i];
  if (out.length !== 4 || new Set(out).size !== 4) return null;
  return { fukuSets: out, removed, added };
}

// 単: 拮抗 (先頭得点差<tokDiffMax) かつ両先頭の年齢差5歳以上の
// ときだけ、1-2着同線でない最弱1点を若いラインの先頭→番手順列
// の素PL上位1点と差替。条件不成立は condition:false で返す
// (材料不足は null)。
export function youngLineLeaderBanteTanSwap1(orders, riders, lineup, tokDiffMax) {
  if (!Array.isArray(orders) || orders.length !== 12) return null;
  if (new Set(orders).size !== 12) return null;
  const ctx = lineDecisionContext(riders, lineup);
  if (!ctx) return null;
  const lines = ctx.lines.filter((L) => ctx.byNum.has(L[0]) && ctx.byNum.has(L[1]));
  if (lines.length < 2)
    return { picks: [...orders], removed: [], added: [], condition: false,
      tokDiff: null, ageDiff: null, youngLine: null };
  const sorted = [...lines].sort((a, b) =>
    ctx.byNum.get(b[0]).tokuten - ctx.byNum.get(a[0]).tokuten);
  const [A, B] = [sorted[0], sorted[1]];
  const tokDiff = ctx.byNum.get(A[0]).tokuten - ctx.byNum.get(B[0]).tokuten;
  const ageA = ctx.byNum.get(A[0]).age, ageB = ctx.byNum.get(B[0]).age;
  const agesOk = typeof ageA === 'number' && Number.isFinite(ageA) &&
    typeof ageB === 'number' && Number.isFinite(ageB);
  const ageDiff = agesOk ? Math.abs(ageA - ageB) : null;
  if (!(tokDiff < tokDiffMax) || ageDiff === null || ageDiff < 5)
    return { picks: [...orders], removed: [], added: [], condition: false,
      tokDiff, ageDiff, youngLine: null };
  const young = ageA < ageB ? A : B;
  const cand = [];
  for (const c of ctx.nums) if (c !== young[0] && c !== young[1])
    cand.push({ o: [young[0], young[1], c], p: ctx.permP([young[0], young[1], c]) });
  cand.sort((x, y) => y.p - x.p);
  const addedAll = cand.map((x) => x.o.join('→')).filter((k) => !orders.includes(k));
  const weak = orders.filter((k) => {
    const o = styleParseO(k);
    return !(ctx.lineOf(o[0]) === ctx.lineOf(o[1]) && ctx.lineOf(o[0]) >= 0);
  }).map((k) => ({ k, p: ctx.permP(styleParseO(k)) }))
    .sort((x, y) => x.p - y.p).map((x) => x.k);
  const n = Math.min(1, weak.length, addedAll.length);
  const removed = weak.slice(0, n), added = addedAll.slice(0, n);
  const picks = [...orders];
  for (let i = 0; i < n; i++) picks[picks.indexOf(removed[i])] = added[i];
  if (picks.length !== 12 || new Set(picks).size !== 12) return null;
  return { picks, removed, added, condition: true, tokDiff, ageDiff,
    youngLine: [...young] };
}

// 直感力版 (2026-12-29 ユーザー指示「3つの想定の展開パターんで新しい
// キャラ予想を増やして」): バック取得回数 (B) 上位3車を主役に、
// 「B1位が取る展開・B2位が取る展開・B3位が取る展開」の3想定で組む
// 追加版。既存版 (本線/厳選（目安2位）/理屈) の入力には一切使わない。
//   主役: 全選手のB回数順 (同数は車番順) 上位3車。
//   想定iの三連単候補: 主役iが1・2着位置にある順列。候補順位は
//     素PL強さ (selKey=得点+脚質pt×0.5、exp(0.72z)) で主役とその
//     ライン相手 (先頭なら番手、番手なら先頭) を2倍にした
//     「そのラインが前に出た想定」の順列確率降順 (同点は車番順の
//     生成順で安定ソート、測定と完全一致)。
//   配分: B1位とB3位のB回数差が2以内 (拮抗) は4/4/4、それ以外は
//     5/4/3。想定間で重複した順列は次候補で補充し12点・重複なし。
//   三連複4組: 主役とライン相手のペアを少なくとも1組含む組を
//     素PL組確率降順に上位4組 (ペアが無いレースは全組から上位4組)。
// 測定 (theory-set/keirin-tenkai-version-20261229、後付け再構成
// 3,403R 2026-11-09〜12-29途中): 単33.6/78.5 (前32.6/69.7・
// 後34.6/87.2・最大払戻除74.6)、複48.6/76.3 (前47.8/76.6・
// 後49.4/76.0・除75.9)。同条件の既存版は本線単1,541R 33.7/67.9
// に対し展開35.3/89.1、厳選単499R 37.5/67.8に対し35.3/114.9
// (最大除88.1)、理屈単605R 42.5/67.9に対し36.0/106.6 (除84.5)。
// 的中は理屈・厳選より低く回収は高い穴寄りの性格。主役定義・
// 想定条件・倍率・配分で約860形探索した中の形で選択バイアスが
// 大きいため、ライブ実績で判定する。並びが無い場合は null
// (呼び出し側が fallback 記録にし、並び補完後に後付け構築する)。
export function buildTenkai(riders, lineup) {
  if (!Array.isArray(lineup) || !lineup.length) return null;
  const ctx = pmContext(riders);
  if (!ctx) return null;
  const { scored, p3, prob } = ctx;
  if (scored.length < 5) return null;
  const riderNums = new Set(scored.map((r) => r.num));
  const bOf = new Map(scored.map((r) => [r.num, typeof r.b === 'number' ? r.b : 0]));
  const heads = [...riderNums].sort((a, b) => (bOf.get(b) - bOf.get(a)) || (a - b)).slice(0, 3);
  if (heads.length !== 3) return null;
  const partner = new Map();
  for (const L of lineup) {
    const LL = (L || []).filter((n) => riderNums.has(n));
    if (LL.length >= 2) { partner.set(LL[0], LL[1]); partner.set(LL[1], LL[0]); }
  }
  const sortedNums = [...riderNums].sort((a, b) => a - b);
  const perms = [];
  for (const a of sortedNums) for (const b of sortedNums) {
    if (b === a) continue;
    for (const c of sortedNums) if (c !== a && c !== b) perms.push([a, b, c]);
  }
  const alloc = (bOf.get(heads[0]) - bOf.get(heads[2]) <= 2) ? [4, 4, 4] : [5, 4, 3];
  const tanOrders = [];
  const used = new Set();
  for (let i = 0; i < 3; i++) {
    const h = heads[i], p = partner.get(h);
    const w = new Map(sortedNums.map((n) => [n, prob.get(n) * ((n === h || n === p) ? 2 : 1)]));
    const tot = [...w.values()].reduce((a, x) => a + x, 0);
    const pw = new Map([...w].map(([n, x]) => [n, x / tot]));
    const p3b = (a, b, c) => {
      const pa = pw.get(a), pb = pw.get(b), pc = pw.get(c);
      return pa * (pb / (1 - pa)) * (pc / (1 - pa - pb));
    };
    const cand = perms.filter((o) => o[0] === h || o[1] === h)
      .sort((a, b) => p3b(b[0], b[1], b[2]) - p3b(a[0], a[1], a[2]));
    let got = 0;
    for (const o of cand) {
      if (got >= alloc[i]) break;
      const key = o.join('→');
      if (used.has(key)) continue;
      used.add(key); tanOrders.push(key); got++;
    }
    if (got < alloc[i]) return null;
  }
  if (tanOrders.length !== 12 || new Set(tanOrders).size !== 12) return null;
  const pSet = (s) => {
    const [a, b, c] = s;
    return p3(a, b, c) + p3(a, c, b) + p3(b, a, c) + p3(b, c, a) + p3(c, a, b) + p3(c, b, a);
  };
  const pairs = heads.filter((h) => partner.has(h)).map((h) => [h, partner.get(h)]);
  const allSets = [];
  for (let i = 0; i < sortedNums.length; i++)
    for (let j = i + 1; j < sortedNums.length; j++)
      for (let k = j + 1; k < sortedNums.length; k++)
        allSets.push([sortedNums[i], sortedNums[j], sortedNums[k]]);
  const pairSets = pairs.length
    ? allSets.filter((s) => pairs.some((pr) => s.includes(pr[0]) && s.includes(pr[1])))
    : allSets;
  const fukuSets = [...pairSets].sort((a, b) => pSet(b) - pSet(a))
    .slice(0, 4).map((s) => s.join('-'));
  // 5車立て等でペア入り組が4組に足りない場合は素PL組確率上位で補充
  if (fukuSets.length < 4) {
    for (const s of [...allSets].sort((a, b) => pSet(b) - pSet(a))) {
      if (fukuSets.length >= 4) break;
      const key = s.join('-');
      if (!fukuSets.includes(key)) fukuSets.push(key);
    }
  }
  if (fukuSets.length !== 4 || new Set(fukuSets).size !== 4) return null;
  return {
    heads, bCounts: heads.map((h) => bOf.get(h)),
    partners: heads.map((h) => partner.get(h) ?? null),
    alloc, tanOrders, fukuSets,
  };
}
