import { swapPlansObs, swapTanBalanceObs, cascadeMainMid12, cascadePMMid12, swapTanTeppanMid12, wideMid12, shadowOrdersMid12, buildRikutsuGensenTan, shadowT10ExcludeBestGoal, rikutsuGensenEOrder, shadowGensenSimPicks, rikutsuGensenAPairPos, t10Add3TypesP, t10Meyasu2PairPos2, buildGensenMeyasu2, meyasu2NineCarSwap, fukuFromTanSetsTop4, rikutsuFukuPairAxis, styleMainTanSwap1, styleMainFukuSashi, styleRikutsuFukuNige, patternTopBestPermSwap1, patternTopFukuSwap2, patternMainTanSwap2, axisMainTanSwap12, thinRikutsuTanSwap2, thinMeyasu2FukuSwap1, meyasu2BanteTanSwap2, lineLeaderBanteTanSwap2, lineSame3FukuSwap1, leaderBantePairFukuSwap1, youngLineLeaderBanteTanSwap1, buildTenkai } from './pm-lib.mjs';

// 三連複オッズの取得・解析と、期待値モデル (共有ライブラリ)
// オッズページ: racedetail URL + ?pageType=odds&kakeshikiType=3renhuku
// 確率モデル: 印・競走得点・補助層の含有からライダーの3着内確率を推定し、
// 組み合わせ確率は積→正規化の近似で出す (モデル推定であり実測ではない)。
export function parseSanrenpukuOdds(html) {
  const start = html.indexOf('複オッズ表 Start');
  const end = html.indexOf('複オッズ表 End');
  if (start < 0 || end < 0) return null;
  const seg = html.slice(start, end);
  const odds = {};
  // ライダーごとの表: 先頭の <th class="nX" colspan="3">A</th> が軸
  const tables = seg.split('<table class="odds_table">').slice(1);
  for (const t of tables) {
    const am = t.match(/<th class="n\d" colspan="3">(\d)<\/th>/);
    if (!am) continue;
    const A = Number(am[1]);
    let B = null;
    const rowRe = /<th class="n\d"(?: rowspan="\d+")?>(\d)<\/th>\s*(?:<th class="n\d">(\d)<\/th>\s*)?<td>([0-9.]+)<\/td>/g;
    let m;
    while ((m = rowRe.exec(t)) !== null) {
      let b, c;
      if (m[2] !== undefined) { b = Number(m[1]); c = Number(m[2]); }
      else { if (B === null) continue; b = B; c = Number(m[1]); }
      B = b;
      const key = [A, b, c].sort((x, y) => x - y).join('-');
      odds[key] = Number(m[3]);
    }
  }
  return Object.keys(odds).length ? odds : null;
}

const MARK_SCORE = { '◎': 3.0, '○': 2.2, '▲': 1.6, '☆': 1.3, '△': 0.7 };
export function comboProbabilities(riders, auxPuku) {
  if (!riders || riders.length < 3) return null;
  const toks = riders.map((r) => r.tokuten || 0);
  const tMin = Math.min(...toks), tMax = Math.max(...toks);
  const auxCount = new Map();
  if (Array.isArray(auxPuku)) for (const c of auxPuku) for (const n of c.split('-').map(Number))
    auxCount.set(n, (auxCount.get(n) || 0) + 1);
  const w = riders.map((r) => {
    const mark = MARK_SCORE[r.gaudiMark] ?? 0.3;
    const tok = tMax > tMin ? (r.tokuten - tMin) / (tMax - tMin) : 0.5;
    const aux = (auxCount.get(r.num) || 0) * 0.45;
    return Math.exp(mark + tok * 1.2 + aux);
  });
  const sum = w.reduce((a, b) => a + b, 0);
  const p3 = riders.map((r, i) => ({ num: r.num, p: 3 * w[i] / sum }));
  // 組み合わせ確率: p_a*p_b*p_c を全組み合わせで正規化
  const combos = new Map();
  let tot = 0;
  for (let i = 0; i < p3.length; i++) for (let j = i + 1; j < p3.length; j++) for (let k = j + 1; k < p3.length; k++) {
    const v = p3[i].p * p3[j].p * p3[k].p;
    combos.set([p3[i].num, p3[j].num, p3[k].num].sort((a, b) => a - b).join('-'), v);
    tot += v;
  }
  if (!(tot > 0)) return null;
  for (const [k, v] of combos) combos.set(k, v / tot);
  return combos;
}

const norm = (s) => s.split('-').map(Number).sort((a, b) => a - b).join('-');
// プラン期待値: 1点100円で買った場合の期待回収率 (1.0 = 収支トントン)
export function planEV(combos, oddsMap, planList) {
  if (!combos || !oddsMap || !Array.isArray(planList) || !planList.length) return null;
  let ev = 0, covered = 0;
  for (const c of planList) {
    const k = norm(c);
    const p = combos.get(k), o = oddsMap[k];
    if (p !== undefined && o) { ev += p * o; covered++; }
  }
  if (!covered) return null;
  return { ev: ev / planList.length, covered, points: planList.length };
}
export function computeEV(race) {
  if (!race || !race.prediction || !race.odds) return null;
  const combos = comboProbabilities(race.riders, race.prediction.auxPuku);
  if (!combos) return null;
  const pl = race.prediction.plans || {};
  return {
    teppan: planEV(combos, race.odds, pl.teppan),
    balance: planEV(combos, race.odds, pl.balance),
    shoubu: planEV(combos, race.odds, pl.shoubu),
  };
}

// ---- 三連単・勝負「厳選セット版」: 展開優先 E2 (ユーザー決定 2026-11-15) ----
// ※ この節の E2 / X4 と、後段の S2 (pickGensenSetByScore) は旧ルールの
// 記録。現行の選定は buildGensen の「鉄板#1＋バランス追加#1」
// (2026-11-30 本採用) に一本化され、pickGensenSet / pickGensenSetByScore
// は現在どの経路からも呼ばれない。
// 厳選セットは2つ: セット1 = 三連複・鉄板ポーションから、セット2 = バランス
// 追加分 (バランスにあって鉄板に無い組み合わせ) から、それぞれ「展開優先 E2」
// ルールで1組ずつ選ぶ。三連単・勝負 = セット1・セット2 それぞれの全6順序
// (ソート済みセットに対する [abc, acb, bac, bca, cab, cba] の生成順、重複除き、
// 計12点)。片方の層にオッズ付き買い目が無い場合は、ある方だけの6点になる。
//
// E2 ルール (ポーションごと): ポーションのオッズ付き組み合わせのうち
// 低オッズ3組を候補とし、
//   1. 展開の軸ペア (本線ラインの先頭車 + 番手) を両方含む組があれば、その中の最小オッズ
//   2. 無ければ軸の先頭車を含む組の中の最小オッズ
//   3. 無ければポーションの最小オッズ (従来ルール)
// 本線ライン = 先頭車の先行プロフィールが最も強いライン。判定は
// 脚質 style (逃>両>捲>追) → 決まり手の逃げ回数 nige → 競走得点 tokuten →
// ◎を含むライン、の順。本線が単騎の場合は軸ペアは先頭車のみに縮退する。
// 並び (lineup) が無いレースは軸が決められないため、従来の最小オッズ選択に
// フォールバックする。
//
// 検証 (2026-11-09〜14 の421レース、保存された確定オッズ+並びで構築):
// 従来の最小オッズ選択が 的中31.1%・回収76.5%・的中万車券7件 だったのに対し、
// E2 は 的中27.8%・回収132.3%・的中万車券9件 (厳選2点の三連複でも
// 的中27.8%・回収73.4%)。四日市10R (2-4-7、三連単¥310,950) のような
// 大物車券を軸ペアで拾えるため、ユーザーが的中率の低下 (約-3.3pt) を
// 受け入れて採用を決定した (2026-11-15)。
// 実運用ではレース前に取得したオッズで構築し、発走後は凍結する
// (結果が出た後に作り直さない) ため、確定オッズの検証値とは多少ずれる。
//
// ---- B: 選定=勝負追加分のレースだけ3組目を追加 (ユーザー決定 2026-11-15) ----
// 3区分 (鉄板 / バランス追加分 / 勝負追加分) の平均オッズを比べ、勝負追加分が
// 選定 (最も低い、同点を含む) になったレースでのみ、勝負追加分の E2 ピックを
// 3組目として全6順序を加える (そのレースだけ18点、他は従来通り12点)。
// 平均は区分内のオッズ付き組み合わせの平均 (除外なし)。検証 (上記421レース、
// 本番コードで再構築): 的中28.7%・回収133.6%・的中万車券10件・平均12.6点、
// 発動は40レース (9.5%)。非発動レースの出力は E2 のみの従来構築と完全一致。
// 3組目のピックだけは、未発売の番兵値 9999.9 を「オッズ無し」として除外した
// 勝負追加分から選ぶ (有効な組が無ければ追加しない)。検証対象では番兵値の
// 除外は発動レースのピックを変えず (421レース全てで出力一致)、朝の発売前
// オッズで幻の組を掴まないための安全策として新しい経路にだけ入れている。
// なお区分平均とセット1・2の選択は、ユーザーが承認した測定 (スタディ) の
// 定義そのままで、番兵値を除外すると発動が41レース・回収133.4% にずれて
// 承認済みの数字を再現できなくなるため、そちらには手を入れていない。
export function minOddsCombo(oddsMap, planList) {
  if (!oddsMap || !Array.isArray(planList) || !planList.length) return null;
  let best = null, bestOdds = Infinity;
  for (const c of planList) {
    const k = norm(c);
    const o = oddsMap[k];
    if (o != null && o < bestOdds) { bestOdds = o; best = k; }
  }
  return best;
}
const STYLE_RANK = { '逃': 3, '両': 2, '捲': 1, '追': 0 };
// 展開の軸ペア: 本線ラインの先頭車と番手を { front, second } で返す。
// 並びが無い・判定できない場合は null (呼び出し側で最小オッズ選択に落とす)。
export function axisPairOf(race) {
  if (!race || !Array.isArray(race.riders) || !Array.isArray(race.lineup) || !race.lineup.length) return null;
  const rider = new Map(race.riders.map((x) => [x.num, x]));
  const hon = race.riders.find((x) => x.gaudiMark === '◎');
  let best = null;
  for (const line of race.lineup) {
    if (!Array.isArray(line) || !line.length) continue;
    const front = rider.get(line[0]);
    if (!front) continue;
    const cand = {
      front: front.num,
      second: line.length >= 2 ? line[1] : null,
      styleRank: STYLE_RANK[front.style] ?? 0,
      nige: front.nige || 0,
      tokuten: front.tokuten || 0,
      hasHon: hon ? line.includes(hon.num) : false,
    };
    if (!best) { best = cand; continue; }
    const better =
      cand.styleRank > best.styleRank ||
      (cand.styleRank === best.styleRank && cand.nige > best.nige) ||
      (cand.styleRank === best.styleRank && cand.nige === best.nige && cand.tokuten > best.tokuten) ||
      (cand.styleRank === best.styleRank && cand.nige === best.nige && cand.tokuten === best.tokuten && cand.hasHon && !best.hasHon);
    if (better) best = cand;
  }
  return best ? { front: best.front, second: best.second } : null;
}
// ポーション (プランの組み合わせリスト) から厳選セットを1組選ぶ (E2)。
// axis が null の場合は従来の最小オッズ選択と同一の結果になる。
export function pickGensenSet(oddsMap, planList, axis) {
  if (!oddsMap || !Array.isArray(planList) || !planList.length) return null;
  const sets = [...new Set(planList.map(norm))].filter((c) => oddsMap[c] != null);
  if (!sets.length) return null;
  const byOdds = (a, b) => oddsMap[a] - oddsMap[b];
  const minOf = (list) => [...list].sort(byOdds)[0];
  if (!axis) return minOf(sets);
  const pairNums = axis.second != null ? [axis.front, axis.second] : [axis.front];
  const hasAll = (c, nums) => { const ns = c.split('-').map(Number); return nums.every((n) => ns.includes(n)); };
  const top3 = [...sets].sort(byOdds).slice(0, 3);
  const withPair = top3.filter((c) => hasAll(c, pairNums));
  if (withPair.length) return minOf(withPair);
  const withKey = top3.filter((c) => hasAll(c, [axis.front]));
  if (withKey.length) return minOf(withKey);
  return minOf(sets);
}
// 厳選セットの構築本体: 三連単・勝負の順序リストと、選ばれたピック
// (セット1・セット2・セット3・選定区分) を一緒に返す。
// picks は prediction.gensenPicks として保存するためのもの (下記参照)。
// 【旧ルール・未使用】オッズを使わない厳選セット選定 (2026-11-16 ユーザー採用「オッズ無し版」、2026-11-30 の本採用で廃止):
// 区分ごとに、本線ラインの軸ペア (先頭+番手) を含む組を優先し、その中で
// 構成選手の競走得点合計が最大の組を選ぶ。軸ペアを含む組が無ければ区分
// 全体で得点合計最大。480レース検証 (確定オッズ再計算): 的中 28.7% /
// 回収 138.5% (オッズ選定の再計算 28.3% / 128.4%)。オッズが要らないため
// 朝の出走表が出た時点で全レース確定でき、再計算値がそのままライブの
// 選定になる。X4 型の入替は効果が無かったため set1+set2 の固定とする。
export function pickGensenSetByScore(planList, axis, tokutenOf) {
  if (!Array.isArray(planList) || !planList.length || !tokutenOf) return null;
  const sets = [...new Set(planList.map(norm))];
  if (!sets.length) return null;
  const sum = (c) => c.split('-').map(Number).reduce((a, n) => a + (tokutenOf(n) || 0), 0);
  const pairNums = axis ? [axis.front, axis.second].filter((n) => n != null) : [];
  const hasAll = (c, nums) => { const ns = c.split('-').map(Number); return nums.every((n) => ns.includes(n)); };
  const withPair = pairNums.length ? sets.filter((c) => hasAll(c, pairNums)) : [];
  const pool = withPair.length ? withPair : sets;
  return [...pool].sort((a, b) => sum(b) - sum(a))[0];
}
// ---- 旧ルール: 鉄板#1＋バランス追加#1 (2026-11-30 ユーザー本採用、
// 2026-12-01 朝生成分まで) ----
// 厳選の2組は固定: セット1 = 三連複・鉄板ポーションのうち保存オッズ
// (三連複オッズ) が最小の組、セット2 = バランス追加分 (バランス−鉄板)
// のうち最小オッズの組。それぞれ全6順序で計12点。
// 測定 (2026-11-30 週次見直し、凍結データ・保存オッズ基準の参考値):
// H2ex (11/24-29、448レース) 旧S2 27.8%/65.7% → 候補 37.6%/73.7%・
// 的中169件、H1 (11/15-22) 34.8%/67.5%、通期 37.0%/71.1% と、
// 3つの独立した切り口すべてで的中・回収とも S2 を上回った。
// このルールは方式D (下記) が作れないレースのフォールバックとして残る。
//
// ---- 現行ルール: 方式D (2026-12-01 ユーザー採用、2026-12-02 朝生成から) ----
// 候補プール = 三連複の排他区分から朝オッズ (三連複オッズ) の安い順に、
// 鉄板区分の上位2組・バランス追加分 (バランス−鉄板) の最安1組・
// 勝負追加分 (勝負−バランス) の最安1組 (最大4組。オッズ付きの組のみ、
// 同点はプラン記載順)。候補の全順序 (最大24通り) を
//   1着選手の R2 キー → 2着 → 3着
// の辞書順 (降順) で並べ、上位12通りを厳選とする (常に12点)。
// R2 キー = 競走得点 + 脚質ポイント (逃5・両3・追1) ×0.5 + ギア補正
// (ギア比 ≧3.93 で +1.0、ギアが無い選手は補正なし。remarkByScore と同じ)。
// 辞書順で R2 キーが完全同点の場合は「方式A順位」で決める: 候補セットを
// (オッズ昇順 → 定義順 [鉄板#1, 鉄板#2, バランス追加#1, 勝負追加#1]) に
// 並べ、セット内は頭の選手の印の優先度 (◎→○→▲→穴→D→その他) の
// 辞書順 (2・3番手も同じ優先度) で展開した順序。D はコア (◎○▲) と
// 穴を除いた選手のうち selKey (得点+脚質pt×0.5、ギア補正なし) が最大の
// 選手 (同点は車番昇順) として再現する。
// 測定 (凍結 2026-11-09〜30、1,617レース、本番コード再現の参考値):
// 方式D 的中37.2%・回収72.5% (最大除外71.3%、前半35.2%/78.7%・
// 後半39.3%/65.8%) に対し、従来ルールは 35.4%/71.1%。方式A (安い
// 2セット丸ごと) は 37.8%/71.2% で的中は上だが回収で劣り、ユーザー
// 基準「的中があまり下がらず回収が高い」で方式D が選ばれた。
// 朝の三連単オッズは保存されないため、通り単位の順位付けは保存データ
// から決定的に計算できる情報 (得点・脚質・ギア・印) だけで行う。
// フォールバック: riders が無い呼び出し、候補プールが12通りに満たない、
// 候補の選手が名簿に無い場合は、従来ルール (鉄板#1+バランス追加#1) で
// 構築する。それも作れない (区分内にオッズ付きの組が無い等) 場合は
// null を返し、そのレースの三連単・勝負は A案のままになる。朝に付か
// なかったレースは fetch-results が発走前にオッズを取得できた時点で
// 初回適用し、発走後は凍結する (従来通り)。
// axis 引数は呼び出し互換のため残すが使わない。anaNum は穴の車番
// (印の優先度と D の再現に必要) で、applyGensenTan が prediction.ana
// から渡す。picks には従来の set1/set2 に加え、方式D の候補プールを
// method:'D' と sets ([{key, portion}]、定義順) として保存する
// (表示カードと検証はこのプール情報を参照する)。
const GENSEN_STYLE_PT = { '逃': 5, '両': 3, '追': 1 };
const gensenSelKey = (r) => (typeof r.tokuten === 'number' ? r.tokuten : 0) + (GENSEN_STYLE_PT[r.style] ?? 0) * 0.5;
const gensenR2Key = (r) => gensenSelKey(r) + (typeof r.gear === 'number' && r.gear >= 3.93 ? 1.0 : 0);
const expandGensenSet = (s) => {
  const [a, b, c] = s.split('-').map(Number);
  return [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]].map((p) => p.join('→'));
};
// 方式D 本体: 候補プール (定義順の { key, portion, odds, defIdx }) から
// 上位12通りを返す。作れない場合は null (呼び出し側でフォールバック)。
function buildGensenDOrders(pool, riders, anaNum) {
  if (!pool.length || !Array.isArray(riders) || !riders.length) return null;
  const riderOf = new Map(riders.map((r) => [r.num, r]));
  for (const s of pool) for (const n of s.key.split('-').map(Number)) if (!riderOf.has(n)) return null;
  // D の再現: コア (◎○▲) と穴を除き selKey 最大 (同点は車番昇順)
  const core = new Set(riders.filter((r) => r.gaudiMark === '◎' || r.gaudiMark === '○' || r.gaudiMark === '▲').map((r) => r.num));
  const rest = riders.filter((r) => !core.has(r.num) && r.num !== anaNum)
    .sort((a, b) => gensenSelKey(b) - gensenSelKey(a) || a.num - b.num);
  const bestDNum = rest.length ? rest[0].num : null;
  const priorityOf = (num) => {
    const r = riderOf.get(num);
    if (r && r.gaudiMark === '◎') return 0;
    if (r && r.gaudiMark === '○') return 1;
    if (r && r.gaudiMark === '▲') return 2;
    if (num === anaNum) return 3;
    if (num === bestDNum) return 4;
    return 5;
  };
  // セット内順位 (印の優先度) つきで各セットの6通りを作る
  const sets = pool.map((s) => ({
    ...s,
    orders: expandGensenSet(s.key).map((o) => {
      const [h, m, t] = o.split('→').map(Number);
      return { order: o, rankKey: [priorityOf(h), priorityOf(m), priorityOf(t)] };
    }).sort((a, b) => a.rankKey[0] - b.rankKey[0] || a.rankKey[1] - b.rankKey[1] || a.rankKey[2] - b.rankKey[2]),
  }));
  // 方式A順位: セットを (オッズ昇順・定義順) に並べ、セット内順位で展開
  const rankedSets = [...sets].sort((a, b) => a.odds - b.odds || a.defIdx - b.defIdx);
  const aIdx = new Map(rankedSets.flatMap((s) => s.orders).map((o, i) => [o.order, i]));
  const allOrders = sets.flatMap((s) => s.orders);
  if (allOrders.length < 12) return null;
  const r2 = new Map(riders.map((r) => [r.num, gensenR2Key(r)]));
  const dRanked = [...allOrders].sort((a, b) => {
    const pa = a.order.split('→').map(Number), pb = b.order.split('→').map(Number);
    for (let i = 0; i < 3; i++) { const d = r2.get(pb[i]) - r2.get(pa[i]); if (d !== 0) return d; }
    return aIdx.get(a.order) - aIdx.get(b.order);
  });
  const orders = dRanked.slice(0, 12).map((o) => o.order);
  return new Set(orders).size === 12 ? orders : null;
}
// ---- 厳選セット新構造 V2 (2026-12-06 ユーザー承認、2026-12-06 朝生成から) ----
// opts.gensenV2 のときだけ、方式Dプール4組が完備し、プール外セット
// (oddsMap 全キーのうちプールに無いもの、オッズ昇順・同点はキー列挙順の
// 安定ソート) が2組以上あり、関係する選手が riders に揃うレースで:
//   三連複 F13: fill4([鉄板#1, バランス追加#1, プール外最安,
//     市場最安4組のうち前3組に含まれない最先]) の4点。fill4 は重複を除き、
//     不足分をプール外→市場最安4組の順で補充して4点固定。
//     picks.fukuSets に portion 'teppan'/'balance'/'outside'/'market'
//     (位置順) で保存する (R1 の fukuSets を置き換える)。
//   三連単 T10 (的中重視): 拡張5組 (プール4定義順＋プール外最安) の
//     全順列 (各組 [abc,acb,bac,bca,cab,cba] の生成順) を R2キー辞書式
//     降順 (同点は生成順を保つ安定ソート) で並べた上位12点。
//   三連単 T16 (回収重視): 拡張6組 (プール4＋プール外最安2組) で同様に
//     上位12点。
//   picks.gensenV2=true、picks.tanOrders={hit:T10, rec:T16} を保存し、
//   buildGensen の戻り orders は T10 (plansTan.shoubu は的中重視)。
//   既存フィールド (set1/set2/set3/selectedPortion/method:'D'/sets) は保持。
// 条件を満たさない場合は現行方式 (方式D＋R1、または従来フォールバック)
// に落とし、picks.fallback='gensen-v2-odds-insufficient' を残す。
// 現行方式自体が作れない場合は従来どおり null。
// 定義は測定スクリプト theory-set/keirin-gensen-narrowing-20261206/
// measure-structure.mjs の F13/T10/T16 と完全一致。測定 (凍結
// 2026-11-09〜12-04、プール4完備1,908レース): F13 的中57.3%・回収75.0% /
// T10 40.4%・74.7% / T16 39.3%・75.4%。
const gensenPerms = ([a, b, c]) => [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]];
function topOrdersR2(sets, riders) {
  const r2 = new Map(riders.map((r) => [r.num, gensenR2Key(r)]));
  return sets.flatMap((k) => gensenPerms(k.split('-').map(Number)))
    .sort((x, y) => {
      for (let i = 0; i < 3; i++) { const d = r2.get(y[i]) - r2.get(x[i]); if (d !== 0) return d; }
      return 0;
    })
    .slice(0, 12).map((o) => o.join('→'));
}
// ---- UT2 (2026-12-06 ユーザー承認、2026-12-07 朝生成から) ----
// 厳選・三連単 T10 (的中重視) の改良。シミュレーション和集合が5人以下
// のレースだけ、拡張5組の R2 順位上位12点のうちシミュレーション想定
// 上位の順序 (完全一致) でない下位順列を、13〜24位の完全一致順列と
// 最大4点まで入れ替える。和集合6人以上・シミュレーション取得不可は
// 現行 T10 のまま。T16 (回収重視) には入れない。12点固定。
// 定義は測定スクリプト theory-set/keirin-gensen-sim-narrowing-20261206/
// measure.mjs の UT2 (boostExact) と完全一致。測定 (凍結 2026-11-09〜
// 12-04、1,908レース): T10 的中40.36%・回収74.73% → UT2 40.78%・
// 76.96% (最大除外73.27→75.50%、前後半とも両指標アップ)。発火は
// 和集合≤5 のうち完全一致順列が13〜24位にあるレース (測定では584R)。
// シミュレーションは表示側 scenarioSim と同一ロジックの複製
// (fetch-and-build.mjs / apply-correction.mjs の複製とも同一)。生成時点
// の riders + lineup だけで計算でき、朝生成時に確定する。
// late-build-lib.mjs (並び取得後の厳選（目安2位）版・理屈版の後付け構築)
// からも使うため export する。ロジックは従来どおり表示側 scenarioSim と同一。
export function gensenScenarioSim(race){
  const rs = race.riders || [];
  if(rs.length < 3 || !(race.lineup || []).length) return null;
  const byNum = {}; rs.forEach(x => { byNum[x.num] = x; });
  let top = null;
  rs.forEach(x => { if(!top || (x.tokuten || 0) > (top.tokuten || 0)) top = x; });
  if(!top) return null;
  let line = null;
  (race.lineup || []).forEach(L => { if(!line && L.includes(top.num)) line = L; });
  if(!line) line = [top.num];
  const lead = byNum[line[0]];
  if(!lead) return null;
  const ban = line.length >= 2 ? byNum[line[1]] : null;
  const third = line.length >= 3 ? byNum[line[2]] : null;
  const atk = (lead.nige || 0) + (lead.makuri || 0);
  const sashi = ban ? (ban.sashi || 0) : 0;
  let rivLine = null, riv = 0;
  (race.lineup || []).forEach(L => {
    if(L === line) return;
    const x = byNum[L[0]]; if(!x) return;
    const a = (x.nige || 0) + (x.makuri || 0);
    if(rivLine === null || a > riv){ riv = a; rivLine = L; }
  });
  // 別線のライン構成 (D/E の軸選出に使う)。mainEntry は本線グループそのもの。
  const grpPairs = (race.lineup || []).map(L => ({ raw: L, nums: L.filter(n => byNum[n]) })).filter(x => x.nums.length);
  const mainEntry = grpPairs.find(x => x.raw === line) || grpPairs.find(x => x.nums.includes(line[0]));
  const nonMainGrps = grpPairs.filter(x => x !== mainEntry).map(x => x.nums);
  const bestByNum = (cands, fn) => {
    let best = null, bv = -Infinity;
    for(const n of cands){ const x = byNum[n]; if(!x) continue; const v = fn(x); if(v > bv || (v === bv && best != null && (x.tokuten || 0) > (byNum[best].tokuten || 0))){ bv = v; best = n; } }
    return best;
  };
  // D軸 = 別線の番手のうち差し回数最上位 (タイは得点)。E軸 = 別線の先頭・単騎のうち捲り回数最上位 (タイは逃+捲、次いで得点)。
  let dAxis = null, dGrp = null;
  {
    const bans = nonMainGrps.filter(g => g.length >= 2).map(g => g[1]);
    if(bans.length){
      dAxis = bestByNum(bans, x => (x.sashi || 0) * 1000 + (x.tokuten || 0));
      dGrp = nonMainGrps.find(g => g[1] === dAxis) || null;
    }
  }
  let eAxis = null, eGrp = null;
  {
    const leaders = nonMainGrps.map(g => g[0]);
    if(leaders.length){
      eAxis = bestByNum(leaders, x => (x.makuri || 0) * 100000 + ((x.nige || 0) + (x.makuri || 0)) * 100 + (x.tokuten || 0));
      eGrp = nonMainGrps.find(g => g[0] === eAxis) || null;
    }
  }
  const dLeadAtk = dGrp ? ((byNum[dGrp[0]] || {}).nige || 0) + ((byNum[dGrp[0]] || {}).makuri || 0) : null;
  const eMakuri = eAxis != null ? (byNum[eAxis].makuri || 0) : null;
  let A = 35.1, B = 19.4, C = 15.1, D = 12.4, E = 18.0;
  if(atk <= 2){ A *= 0.55; E *= 1.55; }
  else if(atk <= 4){ A *= 0.80; }
  else if(atk <= 6){ A *= 0.85; }
  else { A *= 1.20; E *= 0.80; }
  if(!ban){ B = 0; }
  else if(sashi >= 4){ B *= 1.30; A *= 0.92; }
  else if(sashi <= 1){ B *= 0.95; }
  if(riv <= 2){ A *= 1.25; C *= 0.50; }
  else if(riv <= 4){ A *= 1.10; C *= 0.90; }
  else if(riv <= 6){ C *= 0.95; }
  else { A *= 0.90; C *= 1.15; }
  if(dAxis == null){ D = 0; }
  else if(dLeadAtk != null){
    if(dLeadAtk >= 3 && dLeadAtk <= 6) D *= 1.15;
    else if(dLeadAtk >= 7) D *= 1.10;
    else D *= 0.95;
  }
  if(eAxis == null){ E = 0; }
  else if(eMakuri != null){
    if(eMakuri <= 1) E *= 0.85;
    else if(eMakuri <= 3) E *= 1.15;
  }
  const tot = A + B + C + D + E;
  const raw = [A / tot * 100, B / tot * 100, C / tot * 100, D / tot * 100, E / tot * 100];
  const pct = raw.map(v => Math.floor(v));
  let rest = 100 - pct.reduce((a, b) => a + b, 0);
  raw.map((v, i) => [v - pct[i], i]).sort((a, b) => b[0] - a[0]).forEach(([ , i]) => { if(rest > 0){ pct[i]++; rest--; } });
  // 想定上位と隊列
  // 選出ルールは 2026-11-23 の測定 (968レース) で最良だった組み合わせ:
  //   A = 本線の先頭・番手 + 3人目は別線のR2最上位 (完全一致 28.6%→37.2%、前半/後半とも改善)
  //   B = 従来どおり (番手・3番手・先頭)
  //   C = 対抗ラインの並び順3人
  // R2キー = 得点 + 脚質点 (逃5・両3・追1)×0.5 + ギア補正 (3.93以上で+1.0)
  const inLine = new Set(line);
  const byTk = rs.slice().sort((a, b) => (b.tokuten || 0) - (a.tokuten || 0)).map(x => x.num);
  const fill = arr => {
    const out = [];
    arr.forEach(n => { if(n != null && byNum[n] && !out.includes(n)) out.push(n); });
    for(const n of byTk){ if(out.length >= 3) break; if(!out.includes(n)) out.push(n); }
    return out.slice(0, 3);
  };
  const SCEN_STYLE_PTS = { '逃': 5, '両': 3, '追': 1 };
  const r2Of = x => (x.tokuten || 0) + (SCEN_STYLE_PTS[x.style] || 0) * 0.5 + ((x.gear != null && x.gear >= 3.93) ? 1.0 : 0);
  const byR2 = rs.slice().sort((a, b) => r2Of(b) - r2Of(a) || (b.tokuten || 0) - (a.tokuten || 0) || a.num - b.num).map(x => x.num);
  const byTkN = rs.slice().sort((a, b) => (b.tokuten || 0) - (a.tokuten || 0) || a.num - b.num).map(x => x.num);
  const fillBy = (seeds, sortedNums) => {
    const out = [];
    seeds.forEach(n => { if(n != null && byNum[n] && !out.includes(n)) out.push(n); });
    for(const n of sortedNums){ if(out.length >= 3) break; if(!out.includes(n)) out.push(n); }
    return out.slice(0, 3);
  };
  const lineNums = line.filter(n => byNum[n]);
  const outByR2 = byR2.filter(n => !lineNums.includes(n));
  const topA = fillBy([lineNums[0], lineNums[1], outByR2[0]], byR2);
  const topB = ban ? fill([line[1], line[2] != null ? line[2] : line[0], line[0]]) : null;
  const rivLead = rivLine ? rivLine[0] : null;
  const topC = rivLine
    ? fillBy([rivLine[0], rivLine[1], rivLine[2]], byTkN)
    : fill([byTk.find(n => !inLine.has(n)), line[0], line[1]]);
  // D = 別線の差し最上位の番手 + そのラインの先頭 + 本線先頭 (補充は得点順)
  // E = 別線の捲り最上位の先頭・単騎 + その番手 (いれば) + 本線先頭 (補充はR2順)
  // D/E とも 2026-11-23 の測定 (968レース) で追加効果を確認: 完全一致 37.2%→43.0%、勝者入り 90.9%→95.5%
  // D/E フォールバック (想定上位・隊列図の表示専用。%モデルには使わない):
  //   D: 別線に番手のいるラインが無い場合、別線の単騎で差し最上位を軸にする (C のフォールバックと同方針)
  //   E: 別線グループが無い場合、本線以外の選手で捲り最上位を軸にする
  //   それでも軸が無い場合 (全員が本線の1ラインのみ等) は null のまま (説明文のみ)。
  let dTopAxis = dAxis, dTopGrp = dGrp, dFallback = false;
  if(dTopAxis == null){
    const restNums = nonMainGrps.flat();
    if(restNums.length){
      dTopAxis = bestByNum(restNums, x => (x.sashi || 0) * 1000 + (x.tokuten || 0));
      dTopGrp = nonMainGrps.find(g => g.includes(dTopAxis)) || null;
      dFallback = dTopAxis != null;
    }
  }
  let eTopAxis = eAxis, eTopGrp = eGrp, eFallback = false;
  if(eTopAxis == null){
    const restNums = rs.filter(x => !inLine.has(x.num)).map(x => x.num);
    if(restNums.length){
      eTopAxis = bestByNum(restNums, x => (x.makuri || 0) * 100000 + ((x.nige || 0) + (x.makuri || 0)) * 100 + (x.tokuten || 0));
      eTopGrp = null;
      eFallback = eTopAxis != null;
    }
  }
  const topD = dTopAxis != null ? fillBy([dTopAxis, dTopGrp && dTopGrp[0] !== dTopAxis ? dTopGrp[0] : null, lineNums[0]], byTkN) : null;
  const topE = eTopAxis != null ? fillBy([eTopAxis, eTopGrp ? eTopGrp[1] : null, lineNums[0]], byR2) : null;
  const others = (race.lineup || []).filter(L => L !== line);
  const atkOf = L => { const x = byNum[L[0]]; return x ? (x.nige || 0) + (x.makuri || 0) : 0; };
  const midOrder = line.concat(others.slice().sort((a, b) => atkOf(b) - atkOf(a)).flat());
  const startOrder = (race.lineup || []).flat().filter(n => byNum[n]);
  const goalOrder = t => t.concat(midOrder.filter(n => !t.includes(n)));
  const finA = midOrder.slice();
  const finB = topB ? goalOrder(topB) : midOrder.slice();
  const finC = rivLead != null ? [rivLead].concat(midOrder.filter(n => n !== rivLead)) : midOrder.slice();
  const finD = topD ? goalOrder(topD) : midOrder.slice();
  const finE = eTopAxis != null ? [eTopAxis].concat(midOrder.filter(n => n !== eTopAxis)) : midOrder.slice();
  return { line, lead, ban, third, atk, sashi, riv, rivLine, rivLead, pct, topA, topB, topC, topD, topE,
           dAxis, eAxis, dGrp, eGrp, dAxisTop: dTopAxis, dGrpTop: dTopGrp, dFallback, eAxisTop: eTopAxis, eFallback,
           startOrder, midOrder, finA, finB, finC, finD, finE, goalA: goalOrder(topA), goalB: finB, goalC: goalOrder(topC),
           goalD: topD ? goalOrder(topD) : midOrder.slice(), goalE: topE ? goalOrder(topE) : midOrder.slice() };
}

function gensenSimTops(riders, lineup) {
  try {
    const s = gensenScenarioSim({ riders, lineup });
    if (!s) return null;
    const tops = [s.topA, s.topB, s.topC, s.topD, s.topE].filter((t) => t && t.length === 3);
    return tops.length ? tops : null;
  } catch { return null; }
}
function rankedOrdersR2(sets, riders) {
  const r2 = new Map(riders.map((r) => [r.num, gensenR2Key(r)]));
  return sets.flatMap((k) => gensenPerms(k.split('-').map(Number)))
    .sort((x, y) => {
      for (let i = 0; i < 3; i++) { const d = r2.get(y[i]) - r2.get(x[i]); if (d !== 0) return d; }
      return 0;
    });
}
function applyUt2(exp5, riders, lineup) {
  const tops = gensenSimTops(riders, lineup);
  if (!tops) return { applied: false, swaps: 0, unionSize: null, orders: null };
  const union = new Set(tops.flat());
  if (union.size > 5) return { applied: false, swaps: 0, unionSize: union.size, orders: null };
  const ordered = new Set(tops.map((t) => t.join('→')));
  const ordExact = (o) => ordered.has(o.join('→'));
  const ranked = rankedOrdersR2(exp5, riders);
  const out = ranked.slice(0, 12);
  const rest = ranked.slice(12, 24).filter(ordExact);
  let swaps = 0;
  for (let i = 11; i >= 0 && swaps < rest.length && swaps < 4; i--) {
    if (!ordExact(out[i])) { out[i] = rest[swaps++]; }
  }
  return { applied: swaps > 0, swaps, unionSize: union.size, orders: out.map((o) => o.join('→')) };
}
// ---- F3 (2026-12-06 ユーザー承認、2026-12-07 朝生成から) ----
// 厳選・三連単 T10 (UT2 適用後) の改良。UT2 が発火しない和集合6人以上
// のレースだけ、現行12点のうち PL 確率が最も低い1点を、拡張5組の外に
// ある順列の PL 確率最上位 (ただし外す順列の PL 確率の1.5倍以上ある
// 場合のみ) と入れ替える。和集合5人以下・シミュレーション取得不可は
// UT2 適用後のまま。T16 (回収重視)・三連複には入れない。12点固定。
// PL 確率: selKey (得点+脚質点×0.5) を標準化し exp(0.696z) を正規化
// した勝率から Plackett-Luce で順列確率を出す。定義は測定スクリプト
// theory-set/keirin-tan-payout-20261206/measure3.mjs の F3 (E4系・
// 比率1.5) と同一。測定 (凍結 2026-11-09〜12-04、V2成立1,899レース):
// UT2 的中40.81%・回収76.80% → F3 41.02%・79.72% (最大除外
// 75.33→78.06%、前後半とも両指標アップ)。発火は和集合≥6 のうち条件
// を満たすレース (測定では908R)。万車券的中は20件で不変 (中配当帯の
// 効率化であり、万車券を取り込む候補ではない)。
// 測定との差異: オッズ表にあって riders に無い選手を含む組は候補から
// 除外する (測定では確率 NaN として並びに残り、2レースで候補選択が
// 変わったが的中・回収は同一。名簿外選手の順列を本番に入れないため)。
function applyF3(hitOrders, exp5, oddsMap, riders, lineup) {
  const tops = gensenSimTops(riders, lineup);
  if (!tops) return { applied: false, unionSize: null, orders: null, dropped: null, added: null };
  const union = new Set(tops.flat());
  if (union.size < 6) return { applied: false, unionSize: union.size, orders: null, dropped: null, added: null };
  const keys = riders.map(gensenSelKey);
  const mean = keys.reduce((a, x) => a + x, 0) / keys.length;
  const sd = Math.sqrt(keys.reduce((a, x) => a + (x - mean) ** 2, 0) / keys.length) || 1;
  const ex = new Map(riders.map((r, i) => [r.num, Math.exp(0.696 * (keys[i] - mean) / sd)]));
  const tot = [...ex.values()].reduce((a, x) => a + x, 0);
  const pw = new Map([...ex].map(([n, x]) => [n, x / tot]));
  const plProb = ([a, b, c]) => {
    const pa = pw.get(a), pb = pw.get(b), pc = pw.get(c);
    if (pa == null || pb == null || pc == null) return null;
    return pa * (pb / (1 - pa)) * (pc / (1 - pa - pb));
  };
  const exp5Set = new Set(exp5);
  const plOutside = Object.keys(oddsMap).filter((k) => !exp5Set.has(k))
    .flatMap((k) => gensenPerms(k.split('-').map(Number)).map((o) => ({ o: o.join('→'), p: plProb(o) })))
    .filter((x) => x.p != null)
    .sort((a, b) => b.p - a.p);
  const out = [...hitOrders];
  const addX = plOutside.find((x) => !out.includes(x.o));
  if (!addX) return { applied: false, unionSize: union.size, orders: null, dropped: null, added: null };
  let dropIdx = -1, dropP = Infinity;
  out.forEach((o, i) => { const p = plProb(o.split('→').map(Number)) ?? 0; if (p < dropP) { dropP = p; dropIdx = i; } });
  if (dropIdx < 0 || addX.p < dropP * 1.5) return { applied: false, unionSize: union.size, orders: null, dropped: null, added: null };
  const dropped = out[dropIdx];
  out[dropIdx] = addX.o;
  return { applied: true, unionSize: union.size, orders: out, dropped, added: addX.o };
}
// ---- PL勝負 C2NU (2026-12-10 ユーザー採用「的中率回収率アップを採用」、
// 2026-12-10 朝生成から。Y方式) ----
// 三連単・勝負 (plansTan.shoubu) の12点を PL 確率で選び直す。厳選
// (F13/T10/T16) の導出は現行のまま先に行い一切変えず、その後に勝負
// プランだけを差し替える (F6d 案B と同じ順序原則)。tanOrders.hit
// (厳選カードの T10) は現行のまま保存されるため、勝負プランと厳選
// T10 は別物になる。推奨追随は勝負プラン側を使う。
// 定義は再検証 (theory-set/keirin-shoubu-pl-20261210) の C2NU と同一:
//   PL確率: selKey (得点+脚質点×0.5) をレース内標準化し exp(0.72z) を
//     正規化した勝率から Plackett-Luce で順列確率を出す (係数0.72は
//     前半データのみで再調整した値)。
//   C2N: 現行勝負 (= T10) のうちバランスに含まれない順列の PL 下位を
//     最大6点落とし、中核5+E の順列を PL 上位で補って12点にする
//     (バランス順列は落とさない)。
//   UT2類似ブースト: シミュ想定上位の和集合5人以下のレースだけ、
//     中核5+E の PL 順位13–24位にある完全一致順列を、C2N 内の下位の
//     非一致順列と最大4点入れ替える。
// 中核5+E の選定は本番の三連単専用ロジック (fetch-and-build buildPlans
// の anaTan / bestDTan) と同一: 穴は gscore 完備時は gscore 最大 (C3b)、
// それ以外は ☆優先→selKeyTan 最大。D/E は selKeyTan (強い単騎+3.0・
// 地元+2.0 の V4 ボーナス込み) の上位。再検証は selKey 基準だったため、
// 本番ロジック版の数字は凍結データで別途確認済み (実装時検証)。
// 測定 (凍結 2,082R、β=0.72): 前半 的中+4.61pt/回収+12.49pt、後半
// +5.77pt/+10.11pt (現行勝負比、12点固定、最大除外でもプラス)。
// 中核がそろわない・現行勝負が12点でないレースは現行のまま、理由を
// prediction.plShoubu={applied:false, reason} に記録する。
const PLSHOUBU_FROM = '2026-12-10';
const PLSHOUBU_BETA = 0.72;
// 開催場の所在地府県 (地元ボーナス判定。fetch-and-build の VENUE_PREF と同一)
const PLSHOUBU_VENUE_PREF = {
  '函館': '北海道', '青森': '青森', 'いわき平': '福島', '弥彦': '新潟', '前橋': '群馬',
  '取手': '茨城', '宇都宮': '栃木', '大宮': '埼玉', '西武園': '埼玉', '京王閣': '東京',
  '立川': '東京', '松戸': '千葉', '千葉': '千葉', '川崎': '神奈川', '平塚': '神奈川',
  '小田原': '神奈川', '伊東温泉': '静岡', '静岡': '静岡', '名古屋': '愛知', '岐阜': '岐阜',
  '大垣': '岐阜', '豊橋': '愛知', '富山': '富山', '松阪': '三重', '四日市': '三重',
  '福井': '福井', '奈良': '奈良', '向日町': '京都', '和歌山': '和歌山', '岸和田': '大阪',
  '玉野': '岡山', '広島': '広島', '防府': '山口', '高松': '香川', '小松島': '徳島',
  '松山': '愛媛', '高知': '高知', '小倉': '福岡', '久留米': '福岡', '武雄': '佐賀',
  '佐世保': '長崎', '別府': '大分', '熊本': '熊本',
};
function plShoubuCore6(riders, lineup, venuePref) {
  if (!Array.isArray(riders) || riders.length < 6) return null;
  const byMark = (mk) => riders.find((r) => r.gaudiMark === mk);
  const hon = byMark('◎'), tai = byMark('○'), san = byMark('▲');
  if (!hon || !tai || !san) return null;
  const core3 = new Set([hon.num, tai.num, san.num]);
  const others = riders.filter((r) => !core3.has(r.num));
  if (others.length < 3) return null;
  const soloNums = new Set((lineup || []).filter((L) => Array.isArray(L) && L.length === 1).map((L) => L[0]));
  const tanBonus = (r) => {
    let bns = 0;
    if (soloNums.has(r.num) && ((r.age ?? 99) <= 31 || (r.makuri ?? 0) >= 2)) bns += 3.0;
    if (venuePref && String(r.pref || '').replace(/\s+/g, '') === venuePref) bns += 2.0;
    return bns;
  };
  const selKeyTan = (r) => gensenSelKey(r) + tanBonus(r);
  const hasG = riders.every((r) => typeof r.gscore === 'number');
  const gAna = hasG ? [...others].sort((a, b) => b.gscore - a.gscore || gensenSelKey(b) - gensenSelKey(a) || a.num - b.num)[0] : null;
  const starTan = others.filter((r) => r.gaudiMark === '☆').sort((a, b) => selKeyTan(b) - selKeyTan(a))[0];
  const anaTan = gAna || starTan || [...others].sort((a, b) => selKeyTan(b) - selKeyTan(a))[0];
  const restTan = others.filter((r) => r.num !== anaTan.num).sort((a, b) => selKeyTan(b) - selKeyTan(a));
  const D = restTan[0], E = restTan[1];
  if (!D || !E) return null;
  const core6 = [hon.num, tai.num, san.num, anaTan.num, D.num, E.num];
  return new Set(core6).size === 6 ? core6 : null;
}
export function buildPlShoubuC2NU(baseOrders, balanceOrders, riders, lineup, venuePref) {
  if (!Array.isArray(baseOrders) || baseOrders.length !== 12) return null;
  if (new Set(baseOrders).size !== 12) return null;
  const core6 = plShoubuCore6(riders, lineup, venuePref);
  if (!core6) return null;
  const keys = riders.map(gensenSelKey);
  const mean = keys.reduce((a, x) => a + x, 0) / keys.length;
  const sd = Math.sqrt(keys.reduce((a, x) => a + (x - mean) ** 2, 0) / keys.length) || 1;
  const ex = new Map(riders.map((r, i) => [r.num, Math.exp(PLSHOUBU_BETA * (keys[i] - mean) / sd)]));
  const tot = [...ex.values()].reduce((a, x) => a + x, 0);
  const pw = new Map([...ex].map(([n, x]) => [n, x / tot]));
  const plProb = ([a, b, c]) => {
    const pa = pw.get(a), pb = pw.get(b), pc = pw.get(c);
    if (pa == null || pb == null || pc == null) return null;
    return pa * (pb / (1 - pa)) * (pc / (1 - pa - pb));
  };
  const permsOf = (pool) => {
    const out = [];
    for (const a of pool) for (const b of pool) { if (b === a) continue; for (const c of pool) { if (c === a || c === b) continue; out.push([a, b, c]); } }
    return out;
  };
  const byPL = (arr) => [...arr].sort((x, y) => plProb(y) - plProb(x));
  const p6Ranked = byPL(permsOf(core6));
  const balSet = new Set(balanceOrders || []);
  const baseByPL = byPL(baseOrders.map((s) => s.split('→').map(Number))).map((o) => o.join('→'));
  const droppable = baseByPL.filter((k) => !balSet.has(k));
  const dropSet = new Set(droppable.slice(-6));
  const kept = baseOrders.filter((k) => !dropSet.has(k));
  const c2n = [...new Set(kept)];
  for (const o of p6Ranked) { if (c2n.length >= 12) break; const k = o.join('→'); if (!c2n.includes(k)) c2n.push(k); }
  if (c2n.length !== 12) return null;
  // UT2類似ブースト (和集合5人以下だけ)
  let swaps = 0;
  const tops = gensenSimTops(riders, lineup);
  if (tops) {
    const union = new Set(tops.flat());
    if (union.size <= 5) {
      const ordered = new Set(tops.map((t) => t.join('→')));
      const restExact = p6Ranked.slice(12, 24).filter((o) => ordered.has(o.join('→')) && !c2n.includes(o.join('→')));
      const out = [...c2n].sort((a, b) => plProb(b.split('→').map(Number)) - plProb(a.split('→').map(Number)));
      for (let i = out.length - 1; i >= 0 && swaps < restExact.length && swaps < 4; i--) {
        if (!ordered.has(out[i])) { out[i] = restExact[swaps++].join('→'); }
      }
      if (swaps > 0) { c2n.length = 0; c2n.push(...out); }
    }
  }
  if (new Set(c2n).size !== 12) return null;
  return { orders: c2n, core: core6, swaps };
}
function buildGensenV2(pool, oddsMap, riders, opts = {}) {
  if (pool.length !== 4 || !Array.isArray(riders) || !riders.length) return null;
  const poolKeys = pool.map((s) => s.key);
  if (new Set(poolKeys).size !== 4) return null;
  const poolSet = new Set(poolKeys);
  const outside = Object.keys(oddsMap).filter((k) => !poolSet.has(k) && oddsMap[k] != null)
    .sort((a, b) => oddsMap[a] - oddsMap[b]);
  if (outside.length < 2) return null;
  const marketPool = Object.keys(oddsMap).filter((k) => oddsMap[k] != null)
    .sort((a, b) => oddsMap[a] - oddsMap[b]).slice(0, 4);
  const fill4 = (list) => {
    const out = [...new Set(list.filter(Boolean))];
    for (const c of [...outside, ...marketPool]) { if (out.length >= 4) break; if (!out.includes(c)) out.push(c); }
    return out.slice(0, 4);
  };
  const fukuKeys = fill4([poolKeys[0], poolKeys[2], outside[0],
    marketPool.find((k) => ![poolKeys[0], poolKeys[2], outside[0]].includes(k))]);
  if (fukuKeys.length !== 4) return null;
  const exp5 = [...poolKeys, outside[0]];
  const exp6 = [...exp5, outside[1]];
  // 関係する全セットの選手が riders に揃っていること (不正なキーも不可)
  const riderNums = new Set(riders.map((r) => r.num));
  for (const k of [...fukuKeys, ...exp6]) {
    const ns = k.split('-').map(Number);
    if (ns.length !== 3 || new Set(ns).size !== 3 || ns.some((n) => !riderNums.has(n))) return null;
  }
  let hit = topOrdersR2(exp5, riders);
  const rec = topOrdersR2(exp6, riders);
  if (hit.length !== 12 || rec.length !== 12) return null;
  // UT2: T10 (hit) だけを改良する。発火しないレースは hit が現行と同一。
  let ut2 = null;
  if (opts && opts.ut2) {
    const u = applyUt2(exp5, riders, opts.lineup || null);
    if (u.orders && u.orders.length === 12 && new Set(u.orders).size === 12) hit = u.orders;
    ut2 = { applied: u.applied, swaps: u.swaps, unionSize: u.unionSize };
  }
  // F3: UT2 適用後の hit を、和集合6人以上のレースだけ改良する。
  // 発火しないレースは hit が UT2 適用後と同一。
  let f3 = null;
  if (opts && opts.f3) {
    const f = applyF3(hit, exp5, oddsMap, riders, opts.lineup || null);
    if (f.orders && f.orders.length === 12 && new Set(f.orders).size === 12) hit = f.orders;
    f3 = { applied: f.applied, unionSize: f.unionSize, dropped: f.dropped, added: f.added };
  }
  const portions = ['teppan', 'balance', 'outside', 'market'];
  return {
    fukuSets: fukuKeys.map((key, i) => ({ key, portion: portions[i] })),
    hit, rec, ut2, f3,
  };
}
export function buildGensen(plans, oddsMap, axis = null, riders = null, anaNum = null, opts = {}) {
  if (!plans || !oddsMap) return null;
  const tep = [...new Set((plans.teppan || []).map(norm))];
  const tepSet = new Set(tep);
  const bal = [...new Set((plans.balance || []).map(norm))];
  const balSet = new Set(bal);
  const balAdd = bal.filter((c) => !tepSet.has(c));
  const shoAdd = [...new Set((plans.shoubu || []).map(norm))].filter((c) => !balSet.has(c));
  // 区分内順位: オッズ付きの組を最小オッズ順 (同点はプラン記載順 = 安定ソート)
  const byOddsList = (list) => list.filter((c) => oddsMap[c] != null).sort((a, b) => oddsMap[a] - oddsMap[b]);
  const tepSorted = byOddsList(tep);
  const balAddSorted = byOddsList(balAdd);
  const shoAddSorted = byOddsList(shoAdd);
  // 方式D: 候補プール (定義順: 鉄板#1・鉄板#2・バランス追加#1・勝負追加#1)
  const defs = [
    { key: tepSorted[0], portion: 'teppan' },
    { key: tepSorted[1], portion: 'teppan' },
    { key: balAddSorted[0], portion: 'balance' },
    { key: shoAddSorted[0], portion: 'shoubu' },
  ];
  const pool = [];
  defs.forEach((d, i) => { if (d.key != null) pool.push({ key: d.key, portion: d.portion, odds: oddsMap[d.key], defIdx: i }); });
  const gensenV2 = !!(opts && opts.gensenV2);
  const dOrders = buildGensenDOrders(pool, riders, anaNum);
  if (dOrders) {
    const picks = {
      set1: tepSorted.length ? tepSorted[0] : null,
      set2: balAddSorted.length ? balAddSorted[0] : null,
      set3: null, selectedPortion: 'teppan', method: 'D',
      sets: pool.map((s) => ({ key: s.key, portion: s.portion })),
    };
    // 厳選セット新構造 V2 (上記 buildGensenV2 参照)。成立すれば三連複は
    // F13、三連単は T10 (orders) ＋ T16 (tanOrders.rec) になる。
    // 不成立なら現行方式 (方式D＋R1) のまま fallback を残す。
    if (gensenV2) {
      const v2 = buildGensenV2(pool, oddsMap, riders, { ut2: !!(opts && opts.ut2), f3: !!(opts && opts.f3), lineup: opts ? opts.lineup : null });
      if (v2) {
        picks.fukuSets = v2.fukuSets;
        picks.gensenV2 = true;
        picks.tanOrders = { hit: v2.hit, rec: v2.rec };
        if (v2.ut2) picks.ut2 = v2.ut2;
        if (v2.f3) picks.f3 = v2.f3;
        return { orders: v2.hit, picks };
      }
      picks.fallback = 'gensen-v2-odds-insufficient';
    }
    // 厳選・三連複 R1 (2026-12-03 採用、2026-12-04 朝生成から。opts.fukuR1
    // のときだけ保存): 三連複専用セット fukuSets。プール4セットの4枠目
    // (勝負追加#1) を「プール外で三連複オッズ最安のセット」に差し替える。
    // 定義は測定 (theory-set/keirin-gensen-fuku4-20261202/measure-slots.mjs)
    // と同一: oddsMap の全キーのうちプールに無いものをオッズ昇順 (同点は
    // キー列挙順 = 安定ソート) に並べた先頭。候補が無い場合はプールのまま。
    // 方式Dプール (sets) と三連単の並び (orders) は一切変更しない。
    // 測定 (凍結 2026-11-09〜12-01、1,701レース): 的中53.5%・回収74.6%
    // (現行のプールそのまま 49.2%・72.6%)。
    if (opts && opts.fukuR1 && pool.length === 4) {
      const poolKeys = new Set(pool.map((s) => s.key));
      const outside = Object.keys(oddsMap).filter((k) => !poolKeys.has(k) && oddsMap[k] != null)
        .sort((a, b) => oddsMap[a] - oddsMap[b]);
      const fukuSets = pool.map((s) => ({ key: s.key, portion: s.portion }));
      if (outside.length) fukuSets[3] = { key: outside[0], portion: 'outside' };
      picks.fukuSets = fukuSets;
    }
    return { orders: dOrders, picks };
  }
  // フォールバック: 従来ルール (鉄板#1＋バランス追加#1)
  const set1 = tepSorted.length ? tepSorted[0] : null;
  const set2 = balAddSorted.length ? balAddSorted[0] : null;
  if (!set1 || !set2 || set1 === set2) return null;
  const out = [];
  for (const s of [set1, set2]) for (const t of expandGensenSet(s)) if (!out.includes(t)) out.push(t);
  if (!out.length) return null;
  const picks = { set1, set2, set3: null, selectedPortion: 'teppan' };
  if (gensenV2) picks.fallback = 'gensen-v2-odds-insufficient';
  return { orders: out, picks };
}
export function buildGensenTanShoubu(plans, oddsMap, axis = null) {
  const g = buildGensen(plans, oddsMap, axis);
  return g ? g.orders : null;
}
// レースに保存されたオッズから厳選版の三連単・勝負を構築し prediction に反映する。
// 反映できたら true を返し prediction.tanBasis='gensen' を立てる。
// オッズやプランが無く構築できない場合は何もせず false (勝負はA案のまま)。
//
// 厳選ピックの永続化 (2026-11-15 耐久性修正): 構築時に選んだセットを
// prediction.gensenPicks = { set1, set2, set3, selectedPortion } として
// レースデータ自体に保存する。アプリの厳選カードは従来、表示のたびに
// race.odds から再計算していたため、結果取込で確定オッズに差し替わって
// オッズ表が縮んだレースや、保存ジョブの途中状態が入ったレースでは
// カードが消えてしまっていた。ピックを構築時点の値で保存しておけば、
// その後のオッズ差し替えや再保存でカードが消えることはない。
// gensenPicks は追加フィールドであり、plansTan の内容は従来と同一。
// 2026-12-04 朝生成からは picks に三連複専用セット fukuSets (R1) も
// 加わる。表示側は fukuSets があるレースだけそれを使い、無いレース
// (2026-12-03 以前) は従来どおり sets (プール4セット) で描画する。
// 2026-12-06 朝生成からは厳選セット新構造 V2 (上記 buildGensenV2):
// fukuSets は F13、plansTan.shoubu は T10、picks.tanOrders={hit,rec} と
// picks.gensenV2=true が加わる。V2 不成立時は現行方式＋picks.fallback。
// 厳選・三連複 R1 の有効化日 (朝生成の対象日がこの日付以降のときだけ
// fukuSets を保存する)。2026-12-03 の朝生成には絶対に入れないための
// 日付ゲートで、呼び出し側は対象日の日付文字列 (YYYY-MM-DD) を渡す。
const GENSEN_FUKU_R1_FROM = '2026-12-04';
// 厳選セット新構造 V2 の有効化日 (朝生成の対象日がこの日付以降のときだけ
// gensenV2 を渡す。fukuR1 も従来どおり併せて渡し、V2 不成立時の
// フォールバックは方式D＋R1 になる)。
const GENSEN_V2_FROM = '2026-12-06';
// UT2 の有効化日 (朝生成の対象日がこの日付以降のときだけ ut2 を渡す。
// 2026-12-06 の朝生成には絶対に入れないための日付ゲート)。
const GENSEN_UT2_FROM = '2026-12-07';
// F3 の有効化日 (UT2 と同日開始。朝生成の対象日がこの日付以降のとき
// だけ f3 を渡す)。
const GENSEN_F3_FROM = '2026-12-07';
export function applyGensenTan(race, dateStr = null, venueName = null) {
  const p = race && race.prediction;
  if (!p || !p.plans || !p.plansTan) return false;
  const fukuR1 = typeof dateStr === 'string' && dateStr >= GENSEN_FUKU_R1_FROM;
  const gensenV2 = typeof dateStr === 'string' && dateStr >= GENSEN_V2_FROM;
  const ut2 = typeof dateStr === 'string' && dateStr >= GENSEN_UT2_FROM;
  const f3 = typeof dateStr === 'string' && dateStr >= GENSEN_F3_FROM;
  const g = buildGensen(p.plans, race.odds, axisPairOf(race), race.riders, p.ana ? p.ana.num : null, { fukuR1, gensenV2, ut2, f3, lineup: race.lineup || null });
  if (!g) return false;
  p.plansTan.shoubu = g.orders;
  p.tanBasis = 'gensen';
  p.gensenPicks = g.picks;
  // PL勝負 C2NU (Y方式): 厳選導出の後に勝負プランだけ差し替える。
  // gensenPicks (F13/T10/T16) は上で保存した現行のまま変えない。
  if (typeof dateStr === 'string' && dateStr >= PLSHOUBU_FROM) {
    const venuePref = venueName ? (PLSHOUBU_VENUE_PREF[venueName] || null) : null;
    const pl = buildPlShoubuC2NU(g.orders, p.plansTan.balance, race.riders, race.lineup || null, venuePref);
    if (pl) {
      p.plansTan.shoubu = pl.orders;
      p.plShoubu = { applied: true, core: pl.core, swaps: pl.swaps };
    } else {
      p.plShoubu = { applied: false, reason: 'core-or-base-incomplete' };
    }
  } else {
    delete p.plShoubu;
  }
  return true;
}

// F6d (2026-12-07 週次見直し候補、ユーザー承認「案Bで入れる」):
// 三連複・バランスの1点入替。バランス追加層 (鉄板に含まれない組) の
// うちオッズ最高の1点を外し、勝負追加層 (勝負にあってバランスに
// ない組) のうちオッズ最低の1点をバランスへ繰り上げる。点数不変、
// 鉄板・勝負の組は不変、鉄板⊆バランス⊆勝負を維持する。
// 測定 (保存オッズ再計算・参考値、正規化判定): 後半 的中55.10→
// 60.38% / 回収58.58→63.02%。保存オッズの約6割は発走後更新分を
// 含むため、本番は朝生成時点のオッズで判定し、ライブ実績で判定する。
// 案B: 厳選 (F13/T10/T16) の導出を先に行い、候補プールは入替前の
// プラン基準で取る。その後に本関数でバランスを入替える。入替を
// プール導出の前に行うと繰り上げ対象 (= 勝負追加#1) が必ずプールを
// 変えて T10 が両指標ダウンするため (keirin-f6d-20261207 レポート)。
// 呼び出し側は必ず applyGensenTan の後に呼ぶこと。厳選プールの
// 区分所属は入替前プラン基準になるため、validate-lib は
// prediction.f6d から入替前バランスを復元して検証する。
// オッズが無い・入替候補が無いレースは現行のまま、理由を
// prediction.f6d={applied:false, reason} に記録する。二重適用は
// applied フラグで防ぐ (朝に適用済みのレースを結果取得側で再入替
// しない)。朝にオッズ欠如で未適用だったレースは、結果取得側の
// 初回適用経路 (厳選の初回適用と同じ場所) で再試行される。
const F6D_FROM = '2026-12-08';
export function applyF6dBalance(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p || !p.plans) return false;
  if (typeof dateStr !== 'string' || dateStr < F6D_FROM) return false;
  if (p.f6d && p.f6d.applied) return false;
  const plans = p.plans;
  const tep = plans.teppan || [], bal = plans.balance || [], sho = plans.shoubu || [];
  if (!tep.length || !bal.length || !sho.length) { p.f6d = { applied: false, reason: 'plans-incomplete' }; return false; }
  const oddsMap = race.odds;
  if (!oddsMap) { p.f6d = { applied: false, reason: 'odds-missing' }; return false; }
  const tepSet = new Set(tep.map(norm));
  const balNorm = bal.map(norm);
  const balSet = new Set(balNorm);
  // 外す組: バランス追加層のうちオッズ最高 (同点は記載順で先勝ち)。
  // 測定 (candidates3.mjs の f6d) と同一の意味論: バランス追加層に
  // オッズの無い組が1つでもあると「最高」が定まらないため入替しない。
  let dropIdx = -1, dropOdds = -Infinity, balAddMissingOdds = false;
  balNorm.forEach((k, i) => {
    if (tepSet.has(k)) return;
    const o = oddsMap[k];
    if (o == null) { balAddMissingOdds = true; return; }
    if (o > dropOdds) { dropOdds = o; dropIdx = i; }
  });
  if (balAddMissingOdds) { p.f6d = { applied: false, reason: 'odds-insufficient' }; return false; }
  // 繰り上げる組: 勝負追加層のうちオッズ最低 (同点は記載順で先勝ち)
  let addRaw = null, addKey = null, addOdds = Infinity;
  for (const c of sho) {
    const k = norm(c);
    if (balSet.has(k)) continue;
    const o = oddsMap[k];
    if (o != null && o < addOdds) { addOdds = o; addKey = k; addRaw = c; }
  }
  if (dropIdx < 0 || addKey == null) { p.f6d = { applied: false, reason: 'odds-insufficient' }; return false; }
  const dropped = balNorm[dropIdx];
  plans.balance = [...bal.filter((_, i) => i !== dropIdx), addRaw];
  p.f6d = { applied: true, dropped, added: addKey };
  return true;
}

// 本線三連複+PM単バランス 観察型差し替え (2026-12-14 ユーザー採用
// 「底上げ出来る奴を」、2026-12-14 朝生成から適用):
// 本線 plans (2026-12-14分は3段、2026-12-15分からは鉄板・バランス)
// と PM単バランスで、素PL確率最下位の1点を観察型
// (展開シミュレーション5パターンのゴール1・2着＋中盤隊列3・4番手)
// 候補上位と差し替える。点数据え置き。
// 測定は当初文字列一致の的中判定で未ソート表記の組を数え漏らしていた。
// 正規化評価 (keirin-obsswap-dupfix-20261214、2,427R) では本線 鉄板
// 32.4/71.1→38.6/78.3、バランス 55.5/67.3→58.4/70.5、PM単バランス
// 25.2/77.9→26.9/81.7 は両方上だが、本線勝負 69.7/68.0→71.5/67.3 は
// 的中上・回収下でゲート不通過。ユーザー判断 (2026-12-14「本線勝負の
// 差し替えだけ止めて」) で 2026-12-15 朝生成分から本線勝負段は差し替え
// 対象外とし、A案で三連単勝負側も交換していた処理も合わせて止める
// (A案のPM単バランス候補は勝負内の順列に限って入れ子を保つ)。
// Y型: 厳選 (F13/T10/T16)・PL勝負・F6d の導出の後に適用し、厳選プールと
// PL勝負の入力バランスは差し替え前のまま変えない。呼び出し側は必ず
// applyGensenTan → applyF6dBalance の後に呼ぶこと。朝にオッズ欠如で
// 厳選が付かなかったレースは、結果取得側の初回適用経路で
// restoreObsSwapShadow で差し替え前へ戻してから厳選導出をやり直す。
// 差し替え前の本線・PM単バランスは影集計用に obsSwap.shadow に保存する。
// シミュが組めないレースは現行のまま理由を記録する。二重適用は
// applied フラグで防ぐ。過去データは書き換えない。
const OBSSWAP_FROM = '2026-12-14';
// 本線勝負段の差し替え停止日 (2026-12-15 朝生成分から勝負は対象外)。
const OBSSWAP_SHOUBU_STOP_FROM = '2026-12-15';
export function applyObsSwapMain(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p || !p.plans) return false;
  if (typeof dateStr !== 'string' || dateStr < OBSSWAP_FROM) return false;
  if (p.obsSwap && p.obsSwap.applied) return false;
  const swapShoubu = dateStr < OBSSWAP_SHOUBU_STOP_FROM;
  const form = swapShoubu ? 'obs-swap1-main' : 'obs-swap1-main-noshoubu';
  let sim = null;
  try { sim = gensenScenarioSim(race); } catch { sim = null; }
  const shadow = {
    plans: p.plans,
    tanBalance: p.plansTan ? p.plansTan.balance : null,
  };
  const swapped = sim ? swapPlansObs(p.plans, race.riders, sim, { swapShoubu }) : null;
  if (!swapped) {
    p.obsSwap = { applied: false, form, shoubuSwap: swapShoubu, fallback: 'sim-unavailable', shadow };
    return false;
  }
  p.plans = swapped.plans;
  let tanRemoved = [], tanAdded = [], tanShoubuExchanged = false;
  if (p.plansTan && Array.isArray(p.plansTan.balance)) {
    const isACase = p.tanBasis !== 'gensen' && Array.isArray(p.plansTan.shoubu);
    // 2026-12-15分からはA案でも三連単勝負側は交換しない。代わりに
    // PM単バランス候補を勝負内の順列に限って入れ子を保つ。
    const tanOpts = (!swapShoubu && isACase) ? { restrictTo: p.plansTan.shoubu } : {};
    const tanSwapped = swapTanBalanceObs(p.plansTan.balance, race.riders, sim, tanOpts);
    if (tanSwapped) {
      p.plansTan.balance = tanSwapped.picks;
      tanRemoved = tanSwapped.removed;
      tanAdded = tanSwapped.added;
      // 厳選版でないレース (オッズ未取得のA案) では勝負がバランスを
      // 含む形のため、2026-12-14分までは入れ子を保つよう勝負側も同じ
      // 1点を交換していた (点数据え置き。厳選版の勝負・PL勝負は
      // 導出済みのため触らない)。2026-12-15分からは交換しない。
      if (swapShoubu && isACase) {
        for (const rem of tanRemoved) {
          const i = p.plansTan.shoubu.indexOf(rem);
          if (i >= 0 && tanAdded.length && !p.plansTan.shoubu.includes(tanAdded[0])) {
            p.plansTan.shoubu[i] = tanAdded[0];
            tanShoubuExchanged = true;
          }
        }
      }
    }
  }
  p.obsSwap = {
    applied: true, form, shoubuSwap: swapShoubu,
    removed: swapped.removed, added: swapped.added,
    tanBalanceRemoved: tanRemoved, tanBalanceAdded: tanAdded,
    tanShoubuExchanged,
    shadow,
  };
  return true;
}

// 観察型差し替えを影集計 (差し替え前) へ戻す。朝にオッズ欠如で厳選が
// 付かなかったレースを結果取得側で初回適用する際、厳選プールとPL勝負の
// 入力を差し替え前基準に揃えるために使う。戻した後は applyGensenTan →
// applyF6dBalance → applyObsSwapMain の順で再適用する。
export function restoreObsSwapShadow(race) {
  const p = race && race.prediction;
  if (!p || !p.obsSwap || !p.obsSwap.shadow) return false;
  const { plans, tanBalance } = p.obsSwap.shadow;
  if (plans) p.plans = plans;
  if (p.plansTan && tanBalance) {
    // A案勝負で交換した1点もバランス基準へ戻す (2026-12-15分からは
    // 勝負側を交換しないため tanShoubuExchanged=false の記録では戻さない。
    // フラグの無い旧記録は交換済みとして従来どおり戻す)。
    if (p.tanBasis !== 'gensen' && Array.isArray(p.plansTan.shoubu)
      && p.obsSwap.tanShoubuExchanged !== false
      && p.obsSwap.tanBalanceRemoved && p.obsSwap.tanBalanceAdded) {
      for (const add of p.obsSwap.tanBalanceAdded) {
        const i = p.plansTan.shoubu.indexOf(add);
        if (i >= 0 && p.obsSwap.tanBalanceRemoved.length
          && !p.plansTan.shoubu.includes(p.obsSwap.tanBalanceRemoved[0])) {
          p.plansTan.shoubu[i] = p.obsSwap.tanBalanceRemoved[0];
        }
      }
    }
    p.plansTan.balance = tanBalance;
  }
  delete p.obsSwap;
  return true;
}

// 中盤1・2番手連動形 (2026-12-15 ユーザー採用「的中率回収率アップで」、
// 2026-12-16 朝生成から適用):
// 既存の観察型差し替え (5パターンのゴール1・2着＋中盤3・4番手) を
// 土台にした上で、その上に重ねる。本線三連複=連動形、PM版=PM連動、
// PM単鉄板=連動形 (バランスは採用形維持)、ワイド=中盤1-2ペア+現行1点。
// 厳選T10+mid12差替2とPL勝負+mid12差替2は影集計として記録のみ
// (本番変更なし、B候補800R再判定と混ぜない)。
// Y型: 厳選 (F13/T10/T16)・PL勝負・F6d・観察型差し替えの後に適用し、
// 厳選プールとPL勝負の入力は差し替え前基準のまま変えない。推奨判定も
// 不変。呼び出し側は必ず applyObsSwapMain の後に呼ぶこと。
// 差し替え前 (観察型差し替え後) は影集計用に mid12.shadow に保存する。
// シミュが組めないレースは従来形のまま理由を記録する。二重適用は
// applied フラグで防ぐ。過去データは書き換えない。
const MID12_FROM = '2026-12-16';
export function applyMid12Main(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p || !p.plans) return false;
  if (typeof dateStr !== 'string' || dateStr < MID12_FROM) return false;
  if (p.mid12 && p.mid12.applied) return false;
  let sim = null;
  try { sim = gensenScenarioSim(race); } catch { sim = null; }
  const shadow = {
    plans: p.plans,
    plansPM: p.plansPM || null,
    tanTeppan: p.plansTan ? p.plansTan.teppan : null,
    wide: p.wide || null,
  };
  const main = sim ? cascadeMainMid12(p.plans, race.riders, sim) : null;
  if (!main) {
    p.mid12 = { applied: false, form: 'mid12-cascade', fallback: 'sim-unavailable', shadow };
    return false;
  }
  p.plans = main.plans;
  let pmRemoved = null, pmAdded = null;
  if (p.plansPM) {
    const pm = cascadePMMid12(p.plansPM, race.riders, sim);
    if (pm) { p.plansPM = pm.plans; pmRemoved = pm.removed; pmAdded = pm.added; }
  }
  let tanTeppanRemoved = [], tanTeppanAdded = [];
  if (p.plansTan && Array.isArray(p.plansTan.teppan)) {
    const tan = swapTanTeppanMid12(p.plansTan.teppan, race.riders, sim);
    if (tan) {
      p.plansTan.teppan = tan.picks;
      tanTeppanRemoved = tan.removed;
      tanTeppanAdded = tan.added;
    }
  }
  let wideRemoved = [], wideAdded = [];
  if (Array.isArray(p.wide) && p.wide.length) {
    const w = wideMid12(p.wide, sim);
    if (w) {
      p.wide = w.picks;
      wideRemoved = w.removed;
      wideAdded = w.added;
      if (p.widePl && p.widePl.applied) {
        p.widePl = { ...p.widePl, form: 'corrPL+simboost+mid12pair', mid12Pair: true };
      }
    }
  }
  // 影集計 (記録のみ): 厳選T10とPL勝負への mid12 差替2。
  const t10 = p.gensenPicks && p.gensenPicks.tanOrders ? p.gensenPicks.tanOrders.hit : null;
  const shadowT10 = Array.isArray(t10) && t10.length
    ? shadowOrdersMid12(t10, race.riders, sim, 'm12top2') : null;
  const shadowPlShoubu = (p.plShoubu && p.plShoubu.applied && p.plansTan
    && Array.isArray(p.plansTan.shoubu) && p.plansTan.shoubu.length)
    ? shadowOrdersMid12(p.plansTan.shoubu, race.riders, sim, 'both12top3') : null;
  p.mid12 = {
    applied: true, form: 'mid12-cascade',
    removed: main.removed, added: main.added,
    pmRemoved, pmAdded,
    tanTeppanRemoved, tanTeppanAdded,
    wideRemoved, wideAdded,
    shadowT10, shadowPlShoubu,
    shadow,
  };
  return true;
}

// 中盤1・2連動形を影集計 (差し替え前=観察型差し替え後) へ戻す。
// 朝にオッズ欠如で厳選が付かなかったレースを結果取得側で初回適用する際、
// 厳選プールとPL勝負の入力を差し替え前基準に揃えるために使う。戻した後は
// restoreObsSwapShadow → applyGensenTan → applyF6dBalance →
// applyObsSwapMain → applyMid12Main の順で再適用する。
export function restoreMid12Shadow(race) {
  const p = race && race.prediction;
  if (!p || !p.mid12 || !p.mid12.shadow) return false;
  const { plans, plansPM, tanTeppan, wide } = p.mid12.shadow;
  if (plans) p.plans = plans;
  if (plansPM) p.plansPM = plansPM;
  if (p.plansTan && tanTeppan) p.plansTan.teppan = tanTeppan;
  if (wide) p.wide = wide;
  if (p.widePl && p.widePl.mid12Pair) {
    const { mid12Pair, ...rest } = p.widePl;
    p.widePl = { ...rest, form: 'corrPL+simboost' };
  }
  delete p.mid12;
  return true;
}

// 理屈版の厳選セット三連単 (2026-12-16 ユーザー指示「理屈版の厳選
// セット三連単はコレにして」): 2026-12-17 朝生成から、理屈版表示時の
// 厳選セット三連単を bothPos 形 (厳選T10 + mid12差替2 + bothPos差替2、
// pm-lib buildRikutsuGensenTan) として prediction.gensenTanRikutsu に
// 保存する。本線・PM版の厳選 (gensenPicks) と理屈版の三連複・三連単・
// ワイドは変更しない。呼び出し側は applyMid12Main の後に呼ぶこと
// (厳選導出後の値から作るため)。厳選T10が無い/シミュ不可のレースは
// fallback を記録し、表示側は現行の厳選を出す。過去データは書き換えない
// (過去日は表示側計算で後付け検証)。
const RIKUTSU_GENSEN_FROM = '2026-12-17';
export function applyRikutsuGensenTan(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < RIKUTSU_GENSEN_FROM) return false;
  const t10 = p.gensenPicks && p.gensenPicks.tanOrders ? p.gensenPicks.tanOrders.hit : null;
  if (!Array.isArray(t10) || !t10.length) {
    p.gensenTanRikutsu = null;
    p.rikutsuGensen = { applied: false, form: 'mid12+bothPos-swap2', fallback: 'gensen-unavailable' };
    return false;
  }
  let sim = null;
  try { sim = gensenScenarioSim(race); } catch { sim = null; }
  const built = sim ? buildRikutsuGensenTan(t10, race.riders, sim) : null;
  if (!built) {
    p.gensenTanRikutsu = null;
    p.rikutsuGensen = { applied: false, form: 'mid12+bothPos-swap2', fallback: 'sim-unavailable' };
    return false;
  }
  p.gensenTanRikutsu = built.picks;
  p.rikutsuGensen = {
    applied: true, form: 'mid12+bothPos-swap2',
    removed: built.removed, added: built.added,
  };
  return true;
}

// 厳選T10・理屈版厳選の除外形 本番適用 (2026-12-17 ユーザー指示
// 「本日の予想から変えて下さい…厳選セット(該当しない奴を省く)」
// 「理屈版も変えて下さい」): 2026-12-17 の未発走レースから、目安最高
// パターンのゴール1・2着のどちらも含まない順列を除外し条件を満たす
// 候補 (素PL確率降順) で同点数補充した形を本線厳選T10
// (gensenPicks.tanOrders.hit) と理屈版厳選 (gensenTanRikutsu、
// bothPos形の上に重ねる) の本番にする。測定 (厳選保存分787R):
// 本線T10 33.3/69.9 → 33.8/75.2 (両半分両方上)、理屈版厳選
// 39.5/77.2 → 39.5/79.1 (回収上・的中横ばい、厳密ゲートは後半的中
// -0.2で不通過)。旧形は影として保存し週次別集計⑨で比較を継続する
// (shadowT10ExcludeOld / shadowRikutsuGensenOld)。PM版厳選・推奨・
// 他段・三連単勝負 (PL勝負) は変更しない。呼び出し側は
// applyRikutsuGensenTan の後に呼ぶこと (理屈版の土台は旧T10)。
// 再適用時は影の旧形を土台にして冪等にする。発走済み・過去日は
// 呼び出し側/日付ゲートで触らない。sim不可・厳選なしは fallback 記録
// で従来形のまま。
const T10_EXCLUDE_MAIN_FROM = '2026-12-17';
export function applyT10ExcludeMain(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < T10_EXCLUDE_MAIN_FROM) return false;
  let sim = null;
  try { sim = gensenScenarioSim(race); } catch { sim = null; }
  let any = false;
  // 本線厳選T10
  const t10cur = p.gensenPicks && p.gensenPicks.tanOrders ? p.gensenPicks.tanOrders.hit : null;
  const t10base = (p.t10Exclude && p.t10Exclude.applied && Array.isArray(p.shadowT10ExcludeOld) && p.shadowT10ExcludeOld.length)
    ? p.shadowT10ExcludeOld : t10cur;
  if (!Array.isArray(t10base) || !t10base.length) {
    p.shadowT10ExcludeOld = null;
    p.t10Exclude = { applied: false, form: 'bestgoal-any-exclude-refill', fallback: 'gensen-unavailable', from: T10_EXCLUDE_MAIN_FROM };
  } else {
    const built = sim ? shadowT10ExcludeBestGoal(t10base, race.riders, sim) : null;
    if (!built) {
      p.shadowT10ExcludeOld = null;
      p.t10Exclude = { applied: false, form: 'bestgoal-any-exclude-refill', fallback: 'sim-unavailable', from: T10_EXCLUDE_MAIN_FROM };
    } else {
      p.shadowT10ExcludeOld = [...t10base];
      p.gensenPicks.tanOrders.hit = built.picks;
      p.t10Exclude = { applied: true, form: 'bestgoal-any-exclude-refill', removed: built.removed, added: built.added, from: T10_EXCLUDE_MAIN_FROM };
      any = true;
    }
  }
  // 理屈版厳選 (bothPos形の上に同じ除外を重ねる)
  const rkCur = Array.isArray(p.gensenTanRikutsu) && p.gensenTanRikutsu.length ? p.gensenTanRikutsu : null;
  const rkBase = (p.rikutsuGensenExclude && p.rikutsuGensenExclude.applied && Array.isArray(p.shadowRikutsuGensenOld) && p.shadowRikutsuGensenOld.length)
    ? p.shadowRikutsuGensenOld : rkCur;
  if (!rkBase) {
    p.shadowRikutsuGensenOld = null;
    p.rikutsuGensenExclude = { applied: false, form: 'bestgoal-any-exclude-refill', fallback: 'rikutsu-gensen-unavailable', from: T10_EXCLUDE_MAIN_FROM };
  } else {
    const built = sim ? shadowT10ExcludeBestGoal(rkBase, race.riders, sim) : null;
    if (!built) {
      p.shadowRikutsuGensenOld = null;
      p.rikutsuGensenExclude = { applied: false, form: 'bestgoal-any-exclude-refill', fallback: 'sim-unavailable', from: T10_EXCLUDE_MAIN_FROM };
    } else {
      p.shadowRikutsuGensenOld = [...rkBase];
      p.gensenTanRikutsu = built.picks;
      p.rikutsuGensenExclude = { applied: true, form: 'bestgoal-any-exclude-refill', removed: built.removed, added: built.added, from: T10_EXCLUDE_MAIN_FROM };
      any = true;
    }
  }
  delete p.shadowT10Exclude;
  delete p.t10ExcludeShadow;
  return any;
}

// 理屈版厳選のE並び定義 本番適用 (2026-12-17 ユーザー指示。測定で
// 理屈版 39.5/79.1 → 30.7/59.9 と大きく下がることを見た上で
// 「理屈版に適用」「今日の未発走レースから適用して」): 理屈版厳選
// セット三連単 (bothPos形+除外形) の上に、E「捲り・自力決着」
// パターンのゴール想定1・2着の並び定義 (1車だけ含まれる場合は必ず
// 1着か2着位置、2車とも含まれる場合はどちらか少なくとも1車が1着か
// 2着位置) を重ね、違反順列を除外して定義適合候補で同点数補充する。
// 本線厳選・PM版・理屈版三連複/三連単/ワイド・推奨は変更しない。
// 旧形 (E並び適用前) は影として保存し週次で比較を継続する
// (shadowRikutsuGensenEOrderOld)。呼び出し側は applyT10ExcludeMain の
// 後に呼ぶこと。再適用時は影の旧形を土台にして冪等にする。
// 発走済み・過去日は呼び出し側/日付ゲートで触らない。sim不可・
// 理屈版厳選なしは fallback 記録で従来形のまま。
const RIKUTSU_EORDER_FROM = '2026-12-17';
export function applyRikutsuGensenEOrder(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < RIKUTSU_EORDER_FROM) return false;
  const cur = Array.isArray(p.gensenTanRikutsu) && p.gensenTanRikutsu.length ? p.gensenTanRikutsu : null;
  const base = (p.rikutsuGensenEOrder && p.rikutsuGensenEOrder.applied &&
    Array.isArray(p.shadowRikutsuGensenEOrderOld) && p.shadowRikutsuGensenEOrderOld.length)
    ? p.shadowRikutsuGensenEOrderOld : cur;
  if (!base) {
    p.shadowRikutsuGensenEOrderOld = null;
    p.rikutsuGensenEOrder = { applied: false, form: 'e-order-exclude-refill', fallback: 'rikutsu-gensen-unavailable', from: RIKUTSU_EORDER_FROM };
    return false;
  }
  let sim = null;
  try { sim = gensenScenarioSim(race); } catch { sim = null; }
  const built = sim ? rikutsuGensenEOrder(base, race.riders, sim) : null;
  if (!built) {
    p.shadowRikutsuGensenEOrderOld = null;
    p.rikutsuGensenEOrder = { applied: false, form: 'e-order-exclude-refill', fallback: 'sim-unavailable', from: RIKUTSU_EORDER_FROM };
    return false;
  }
  p.shadowRikutsuGensenEOrderOld = [...base];
  p.gensenTanRikutsu = built.picks;
  p.rikutsuGensenEOrder = {
    applied: true, form: 'e-order-exclude-refill',
    removed: built.removed, added: built.added, from: RIKUTSU_EORDER_FROM,
  };
  return true;
}

// 厳選シミュレーション買い目差し替え 本番適用 (2026-12-17 ユーザー
// 指示「的中率回収率共にアップを見込んで今からの残りレースに適用」。
// 当初は影集計の予定だったが同日夜に本番適用へ変更):
//   1. 本線厳選T10 (除外形) + pairPos5点差替を本番にする
//      測定 (厳選保存分787R): 33.8/75.2 → 37.9/80.9
//      (前半32.8/66.6→36.9/73.5・後半34.8/83.9→38.8/88.3、
//       両半分両方上・最大配当除きも上)
//   2. 理屈版厳選をE並び適用前形 (除外形まで) + goalfin2点差替に
//      本番変更する。E並び定義は理屈版厳選から外れる
//      測定: 適用前39.5/79.1 → 40.4/80.9 (前半38.2/69.9→
//      38.9/71.5・後半40.9/88.2→41.9/90.3、両半分両方上)。
//      E並び形30.7/59.9と比べると大きく上
// 2026-12-17の未発走レースから適用し、明日以降の朝生成分も本番。
// 発走済み・過去日は呼び出し側/日付ゲートで触らない。旧形は影として
// 保存し週次別集計⑪で本番vs旧形影を比較する
// (shadowT10SimPairPosOld = 除外形の本線厳選、
//  shadowRikutsuGensenSimOld = E並び形の理屈版厳選)。
// 呼び出し側は applyRikutsuGensenEOrder の後に呼ぶこと (理屈版の土台
// はE並び旧形影 = 適用前形)。再適用時は影の旧形/適用前形を土台に
// して冪等にする。sim不可・厳選なしは fallback 記録で従来形のまま。
// 他段・推奨・PM版・理屈版三連複/三連単/ワイドは変更しない。
// B候補800R再判定・除外形旧形影 (別集計⑨)・E並び旧形影 (別集計⑩)
// とは混ぜない。
const GENSEN_SIM_MAIN_FROM = '2026-12-17';
export function applyGensenSimMain(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < GENSEN_SIM_MAIN_FROM) return false;
  let sim = null;
  try { sim = gensenScenarioSim(race); } catch { sim = null; }
  let any = false;
  // 1. 本線厳選T10 + pairPos5点差替
  const t10cur = p.gensenPicks && p.gensenPicks.tanOrders ? p.gensenPicks.tanOrders.hit : null;
  const t10base = (p.t10SimPairPos && p.t10SimPairPos.applied &&
    Array.isArray(p.shadowT10SimPairPosOld) && p.shadowT10SimPairPosOld.length)
    ? p.shadowT10SimPairPosOld : t10cur;
  if (!Array.isArray(t10base) || !t10base.length) {
    p.shadowT10SimPairPosOld = null;
    p.t10SimPairPos = { applied: false, form: 'pairPos5-swap', fallback: 'gensen-unavailable', from: GENSEN_SIM_MAIN_FROM };
  } else {
    const built = sim ? shadowGensenSimPicks(t10base, race.riders, sim, 'pairPos', 5) : null;
    if (!built) {
      p.shadowT10SimPairPosOld = null;
      p.t10SimPairPos = { applied: false, form: 'pairPos5-swap', fallback: 'sim-unavailable', from: GENSEN_SIM_MAIN_FROM };
    } else {
      p.shadowT10SimPairPosOld = [...t10base];
      p.gensenPicks.tanOrders.hit = built.picks;
      p.t10SimPairPos = { applied: true, form: 'pairPos5-swap', removed: built.removed, added: built.added, from: GENSEN_SIM_MAIN_FROM };
      any = true;
    }
  }
  // 2. 理屈版厳選: E並び適用前形 + goalfin2点差替 (E並び定義は外れる)
  const rkCur = Array.isArray(p.gensenTanRikutsu) && p.gensenTanRikutsu.length ? p.gensenTanRikutsu : null;
  const rkBase = (p.rikutsuGensenEOrder && p.rikutsuGensenEOrder.applied &&
    Array.isArray(p.shadowRikutsuGensenEOrderOld) && p.shadowRikutsuGensenEOrderOld.length)
    ? p.shadowRikutsuGensenEOrderOld
    : ((p.rikutsuGensenSim && p.rikutsuGensenSim.applied &&
        Array.isArray(p.shadowRikutsuGensenSimOld) && p.shadowRikutsuGensenSimOld.length)
      ? p.shadowRikutsuGensenSimOld : rkCur);
  const rkOld = (p.rikutsuGensenSim && p.rikutsuGensenSim.applied &&
    Array.isArray(p.shadowRikutsuGensenSimOld) && p.shadowRikutsuGensenSimOld.length)
    ? p.shadowRikutsuGensenSimOld : rkCur;
  if (!rkBase) {
    p.shadowRikutsuGensenSimOld = null;
    p.rikutsuGensenSim = { applied: false, form: 'pre-eorder+goalfin2-swap', fallback: 'rikutsu-gensen-unavailable', from: GENSEN_SIM_MAIN_FROM };
  } else {
    const built = sim ? shadowGensenSimPicks(rkBase, race.riders, sim, 'goalfin', 2) : null;
    if (!built) {
      p.shadowRikutsuGensenSimOld = null;
      p.rikutsuGensenSim = { applied: false, form: 'pre-eorder+goalfin2-swap', fallback: 'sim-unavailable', from: GENSEN_SIM_MAIN_FROM };
    } else {
      p.shadowRikutsuGensenSimOld = rkOld ? [...rkOld] : null;
      p.gensenTanRikutsu = built.picks;
      p.rikutsuGensenSim = { applied: true, form: 'pre-eorder+goalfin2-swap', removed: built.removed, added: built.added, from: GENSEN_SIM_MAIN_FROM };
      any = true;
    }
  }
  return any;
}

// 理屈版厳選のA基準形 本番適用 (2026-12-18 ユーザー指示「aが一番
// 高いなら今日からaで」「理屈版だけA基準に変えて」): 理屈版厳選
// セット三連単の基準を目安最高パターンからAパターンに変え、現行形
// (bothPos形+除外形+goalfin2点差替) の上にAパターンのゴール1・2着対を
// 1・2着位置に置く順列を弱い点と2点差し替える (pm-lib
// rikutsuGensenAPairPos)。測定 (厳選保存分787R): 40.4/80.9 →
// 40.8/82.4 (前半39.7/73.2・後半41.9/91.6、全体両方上だが後半的中
// 横ばいで厳密ゲート不通過)。2026-12-18の未発走レース (朝生成前なら
// 朝生成分) から適用し、明日以降も本番。発走済み・過去日は呼び出し側/
// 日付ゲートで触らない。本線厳選・PM版・理屈版三連複/三連単/ワイド・
// 推奨は変更しない。旧形は影として保存し週次別集計⑫で比較する
// (shadowRikutsuGensenABasisOld)。呼び出し側は applyGensenSimMain の
// 後に呼ぶこと。再適用時は影の旧形を土台にして冪等にする。sim不可・
// 理屈版厳選なしは fallback 記録で従来形のまま。
const RIKUTSU_ABASIS_FROM = '2026-12-18';
export function applyRikutsuGensenABasis(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < RIKUTSU_ABASIS_FROM) return false;
  const cur = Array.isArray(p.gensenTanRikutsu) && p.gensenTanRikutsu.length ? p.gensenTanRikutsu : null;
  const base = (p.rikutsuGensenABasis && p.rikutsuGensenABasis.applied &&
    Array.isArray(p.shadowRikutsuGensenABasisOld) && p.shadowRikutsuGensenABasisOld.length)
    ? p.shadowRikutsuGensenABasisOld : cur;
  if (!base) {
    p.shadowRikutsuGensenABasisOld = null;
    p.rikutsuGensenABasis = { applied: false, form: 'a-pairPos2-swap', fallback: 'rikutsu-gensen-unavailable', from: RIKUTSU_ABASIS_FROM };
    return false;
  }
  let sim = null;
  try { sim = gensenScenarioSim(race); } catch { sim = null; }
  const built = sim ? rikutsuGensenAPairPos(base, race.riders, sim) : null;
  if (!built) {
    p.shadowRikutsuGensenABasisOld = null;
    p.rikutsuGensenABasis = { applied: false, form: 'a-pairPos2-swap', fallback: 'sim-unavailable', from: RIKUTSU_ABASIS_FROM };
    return false;
  }
  p.shadowRikutsuGensenABasisOld = [...base];
  p.gensenTanRikutsu = built.picks;
  p.rikutsuGensenABasis = {
    applied: true, form: 'a-pairPos2-swap',
    removed: built.removed, added: built.added, from: RIKUTSU_ABASIS_FROM,
  };
  return true;
}

// 本線厳選への追加3種差し替え 本番適用 (2026-12-19 ユーザー指示
// 「本線に今日から入れる」): 本線厳選セット三連単・的中重視 (除外形+
// pairPos5点差替) の上に、追加3種 (読みP・位置定義、pm-lib
// t10Add3TypesP) を配分2/1/1で計4点差し替える。測定 (厳選保存分787R):
// 37.9/80.9 → 39.1/89.2 (両半分両方上・最大配当除きも両半分上、厳密
// ゲート通過。配分探索約120形の選択バイアスあり)。2026-12-19の未発走
// レース (朝生成前なら朝生成分) から適用し、明日以降も本番。発走済み・
// 過去日は呼び出し側/日付ゲートで触らない。理屈版・PM版・回収重視・
// 厳選三連複・推奨・他段は変更しない (理屈版の土台を変えないため、
// 呼び出し側は applyRikutsuGensenABasis の後に呼ぶこと)。旧形は影として
// 保存し週次別集計⑬で比較する (shadowT10Add3Old)。再適用時は影の旧形を
// 土台にして冪等にする。sim不可・厳選なしは fallback 記録で従来形のまま。
const T10_ADD3_MAIN_FROM = '2026-12-19';
export function applyT10Add3Main(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < T10_ADD3_MAIN_FROM) return false;
  const cur = p.gensenPicks && p.gensenPicks.tanOrders ? p.gensenPicks.tanOrders.hit : null;
  const base = (p.t10Add3 && p.t10Add3.applied &&
    Array.isArray(p.shadowT10Add3Old) && p.shadowT10Add3Old.length)
    ? p.shadowT10Add3Old : cur;
  if (!Array.isArray(base) || !base.length) {
    p.shadowT10Add3Old = null;
    p.t10Add3 = { applied: false, form: 'add3P-2/1/1-swap', fallback: 'gensen-unavailable', from: T10_ADD3_MAIN_FROM };
    return false;
  }
  let sim = null;
  try { sim = gensenScenarioSim(race); } catch { sim = null; }
  const built = sim ? t10Add3TypesP(base, race.riders, sim) : null;
  if (!built) {
    p.shadowT10Add3Old = null;
    p.t10Add3 = { applied: false, form: 'add3P-2/1/1-swap', fallback: 'sim-unavailable', from: T10_ADD3_MAIN_FROM };
    return false;
  }
  p.shadowT10Add3Old = [...base];
  p.gensenPicks.tanOrders.hit = built.picks;
  p.t10Add3 = {
    applied: true, form: 'add3P-2/1/1-swap',
    removed: built.removed, added: built.added, from: T10_ADD3_MAIN_FROM,
  };
  return true;
}

// 本線厳選への目安2位対pairPos2点差し替え 本番適用 (2026-12-21
// ユーザー指示「本線に今日から入れる」): 本線厳選セット三連単・
// 的中重視 (除外形+pairPos5点+追加3種差し替え) の上に、目安2位
// パターン最終周回1・2着対を1・2着位置に置く順列 (素PL上位、
// 既存分を除く新規2点) を素PL最弱2点と差し替える。測定
// (厳選保存+sim可1,040R): 32.6/65.6 → 34.7/76.6 (両半分両方上・
// 最大配当除きも上、厳密ゲート通過。土台構成が期間中に変化、
// 現行構成期間253R、45形探索+過去累積の選択バイアスあり)。
// 2026-12-21の未発走レースから適用し、明日以降も本番。発走済み・
// 過去日は呼び出し側/日付ゲートで触らない。理屈版・厳選（目安2位）
// 版・回収重視・厳選三連複・推奨・他段は変更しない (理屈版の土台を
// 変えないため、呼び出し側は applyRikutsuGensenABasis と
// applyT10Add3Main の後に呼ぶこと)。旧形は影として保存し週次
// 別集計⑮で比較する (shadowT10Meyasu2Old)。再適用時は影の旧形を
// 土台にして冪等にする。sim不可・厳選なしは fallback 記録で
// 従来形のまま。
const T10_MEYASU2_MAIN_FROM = '2026-12-21';
export function applyT10Meyasu2Main(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < T10_MEYASU2_MAIN_FROM) return false;
  const cur = p.gensenPicks && p.gensenPicks.tanOrders ? p.gensenPicks.tanOrders.hit : null;
  const base = (p.t10Meyasu2 && p.t10Meyasu2.applied &&
    Array.isArray(p.shadowT10Meyasu2Old) && p.shadowT10Meyasu2Old.length)
    ? p.shadowT10Meyasu2Old : cur;
  if (!Array.isArray(base) || base.length !== 12) {
    p.shadowT10Meyasu2Old = null;
    p.t10Meyasu2 = { applied: false, form: 'meyasu2-pairPos2-swap', fallback: 'gensen-unavailable', from: T10_MEYASU2_MAIN_FROM };
    return false;
  }
  let sim = null;
  try { sim = gensenScenarioSim(race); } catch { sim = null; }
  const built = sim ? t10Meyasu2PairPos2(base, race.riders, sim) : null;
  if (!built) {
    p.shadowT10Meyasu2Old = null;
    p.t10Meyasu2 = { applied: false, form: 'meyasu2-pairPos2-swap', fallback: 'sim-unavailable', from: T10_MEYASU2_MAIN_FROM };
    return false;
  }
  p.shadowT10Meyasu2Old = [...base];
  p.gensenPicks.tanOrders.hit = built.picks;
  p.t10Meyasu2 = {
    applied: true, form: 'meyasu2-pairPos2-swap',
    pattern: built.pattern, pair: built.pair,
    removed: built.removed, added: built.added, from: T10_MEYASU2_MAIN_FROM,
  };
  return true;
}

// 厳選（目安2位）版の記録 (2026-12-19 ユーザー指示「厳選のみ予想をPMの
// 替わりに追加して今日のからでよい」): 表示切替を 現行 / 厳選（目安2位） /
// 理屈 に替え、PM版三連複の切替表示だけを外す。厳選版は段なしで厳選
// セットのみ (三連複4組 45.6/80.8・三連単12点は条件付き配分
// 36.8/92.8、厳選保存分787R、約99形探索の選択バイアス大。
// 旧形4/4/4固定は shadowTanOrders に影保存し週次別集計⑭で判定)。
// 2026-12-19の未発走レースから
// 記録し、明日以降も本番。発走済み・過去日は呼び出し側/日付ゲートで
// 触らない (過去日は表示側の後付け検証計算のみ)。
// PM単 (三連単・鉄板/バランスの本線) と plansPM 等の影集計用保存は
// 従来どおり継続する。本線厳選 (追加3種)・理屈版は変更しない。
// sim不可は fallback 記録で表示側に注記を出す。
const GENSEN_MEYASU2_FROM = '2026-12-19';
const GENSEN_MEYASU2_9CAR_FROM = '2026-12-23';
export function applyGensenMeyasu2(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < GENSEN_MEYASU2_FROM) return false;
  let sim = null;
  try { sim = gensenScenarioSim(race); } catch { sim = null; }
  const built = sim ? buildGensenMeyasu2(race.riders, sim) : null;
  if (!built) {
    p.gensenMeyasu2 = { applied: false, form: 'meyasu2-fin-condalloc+fuku4', fallback: 'sim-unavailable', from: GENSEN_MEYASU2_FROM };
    return false;
  }
  // 9車立て差し替え (2026-12-23 ユーザー指示「今日のから入れるが、
  // 9車のみ」): 9車・目安1位−2位差>5%だけ最弱4点を目安1位goal対
  // pairPos順列で差し替え。7車・差<=5%・過去日は従来形のまま。
  // 旧形は shadowNineCarOldTanOrders に影保存 (週次別集計⑯)。
  let tanOrders = built.tanOrders;
  let nineCar = null;
  let shadowNineCarOldTanOrders = null;
  if (dateStr >= GENSEN_MEYASU2_9CAR_FROM) {
    const swapped = meyasu2NineCarSwap(built.tanOrders, race.riders, sim);
    if (swapped) {
      shadowNineCarOldTanOrders = [...built.tanOrders];
      tanOrders = swapped.picks;
      nineCar = {
        applied: true, form: 'meyasu2-9car-goal1-pairPos4-swap',
        pattern: swapped.pattern, pair: swapped.pair,
        removed: swapped.removed, added: swapped.added,
        pctDiff: swapped.pctDiff, from: GENSEN_MEYASU2_9CAR_FROM,
      };
    } else {
      nineCar = {
        applied: false, form: 'meyasu2-9car-goal1-pairPos4-swap',
        reason: (race.riders || []).length !== 9 ? 'not-9car' : 'diff<=5-or-unavailable',
        from: GENSEN_MEYASU2_9CAR_FROM,
      };
    }
  }
  p.gensenMeyasu2 = {
    applied: true, form: 'meyasu2-fin-condalloc+fuku4',
    pattern: built.pattern, pair: built.pair,
    fukuSets: built.fukuSets, tanOrders,
    shadowTanOrders: built.shadowTanOrders,
    alloc: built.alloc, pctDiff: built.pctDiff,
    from: GENSEN_MEYASU2_FROM,
    ...(nineCar ? { nineCar, shadowNineCarOldTanOrders } : {}),
  };
  return true;
}

// 厳選セット三連複の絡め方変更 本番適用 (2026-12-24 ユーザー指示
// 「複だけ今日のから入れる」): 三連単は全版変更なし、複4点だけ作り替える。
//   本線複・厳選（目安2位）版複 = 各版の現行単12点に含まれる組から
//     素PL組確率上位4組 (pm-lib fukuFromTanSetsTop4)
//   理屈版複 = 理屈版単の出現回数上位2車 (R1・R2) を全点に含める組から
//     素PL組確率上位4組 (pm-lib rikutsuFukuPairAxis)。理屈版複は従来
//     本線と共通だったため prediction.gensenFukuRikutsu に分離保存する。
// 測定 (後付け再構成1,172R、114形探索で選択バイアス大):
//   本線 42.7/73.7(除71.8)→46.2/76.4(除74.8)、
//   目安2位版 45.2/76.1(除74.9)→47.3/83.0(除80.6)、
//   理屈版 42.7/73.7(除71.8)→45.6/79.7(除74.1)。両半分とも両方上。
// 2026-12-24以降の未発走・朝生成から適用。発走済み・過去日は呼び出し側/
// 日付ゲートで触らない。呼び出し側は単の全差し替え (本線追加3種・
// 目安2位対・理屈版A基準・厳選版9車) の後に呼ぶこと (単の組から複を
// 落とすため)。旧複は prediction.gensenFukuKarame.*.shadowFukuSets に
// 影保存し週次別集計⑰で判定する。再適用時は影の旧複を保持し冪等にする
// (新複で影を上書きしない)。材料が無い版は fallback 記録で従来形のまま。
const GENSEN_FUKU_KARAME_FROM = '2026-12-24';
export function applyGensenFukuKarame(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < GENSEN_FUKU_KARAME_FROM) return false;
  const normKey = (s) => String(s).replace(/→/g, '-').split('-').map(Number)
    .sort((a, b) => a - b).join('-');
  const prev = (p.gensenFukuKarame && p.gensenFukuKarame.applied) ? p.gensenFukuKarame : null;
  const oldMainKeys = () => {
    if (prev && prev.main && Array.isArray(prev.main.shadowFukuSets) && prev.main.shadowFukuSets.length === 4)
      return [...prev.main.shadowFukuSets];
    const fs = p.gensenPicks && p.gensenPicks.fukuSets;
    if (Array.isArray(fs) && fs.length === 4 && fs.every((s) => s && typeof s.key === 'string'))
      return fs.map((s) => normKey(s.key));
    return null;
  };
  const rec = {
    applied: false, form: 'tan-sets-pl-top4+rikutsu-pair-axis', from: GENSEN_FUKU_KARAME_FROM,
  };
  // 本線複
  {
    const tan = p.gensenPicks && p.gensenPicks.tanOrders ? p.gensenPicks.tanOrders.hit : null;
    const shadow = oldMainKeys();
    const built = (Array.isArray(tan) && tan.length === 12 && shadow)
      ? fukuFromTanSetsTop4(tan, race.riders) : null;
    if (built) {
      p.gensenPicks.fukuSets = built.map((key) => ({ key, portion: 'karame' }));
      rec.main = { applied: true, form: 'tan-sets-pl-top4', fukuSets: built, shadowFukuSets: shadow };
      rec.applied = true;
    } else {
      rec.main = { applied: false, form: 'tan-sets-pl-top4', fallback: 'gensen-unavailable', shadowFukuSets: shadow };
    }
  }
  // 厳選（目安2位）版複
  {
    const gm = p.gensenMeyasu2;
    const shadow = (prev && prev.meyasu2 && Array.isArray(prev.meyasu2.shadowFukuSets) &&
      prev.meyasu2.shadowFukuSets.length === 4)
      ? [...prev.meyasu2.shadowFukuSets]
      : (gm && gm.applied && Array.isArray(gm.fukuSets) && gm.fukuSets.length === 4
        ? gm.fukuSets.map(normKey) : null);
    const built = (gm && gm.applied && Array.isArray(gm.tanOrders) && gm.tanOrders.length === 12 && shadow)
      ? fukuFromTanSetsTop4(gm.tanOrders, race.riders) : null;
    if (built) {
      gm.fukuSets = built;
      rec.meyasu2 = { applied: true, form: 'tan-sets-pl-top4', fukuSets: built, shadowFukuSets: shadow };
      rec.applied = true;
    } else {
      rec.meyasu2 = { applied: false, form: 'tan-sets-pl-top4', fallback: 'gensen-meyasu2-unavailable', shadowFukuSets: shadow };
    }
  }
  // 理屈版複 (本線共通から分離)
  {
    const tan = Array.isArray(p.gensenTanRikutsu) ? p.gensenTanRikutsu : null;
    const shadow = (prev && prev.rikutsu && Array.isArray(prev.rikutsu.shadowFukuSets) &&
      prev.rikutsu.shadowFukuSets.length === 4)
      ? [...prev.rikutsu.shadowFukuSets] : oldMainKeys();
    const built = (tan && tan.length === 12 && shadow)
      ? rikutsuFukuPairAxis(tan, race.riders) : null;
    if (built) {
      p.gensenFukuRikutsu = built.fukuSets;
      rec.rikutsu = {
        applied: true, form: 'pair-axis-r1r2', axis: built.axis,
        fukuSets: built.fukuSets, shadowFukuSets: shadow,
      };
      rec.applied = true;
    } else {
      rec.rikutsu = { applied: false, form: 'pair-axis-r1r2', fallback: 'rikutsu-gensen-unavailable', shadowFukuSets: shadow };
    }
  }
  p.gensenFukuKarame = rec;
  return rec.applied;
}

// 脚質＝性格の上がる形3つ 本番適用 (2026-12-25 ユーザー指示「上がる形を
// 次の生成から入れる」、確認済み範囲は下記3形のみ。厳選（目安2位）版は
// 変更なし、単12点・複4点不変):
//   本線単 差替1 逃揺れ幅gamma0.4: 38.4/80.2(除78.3)→39.2/81.8(除79.9)
//   本線複 差し度beta0.2:         46.7/77.3(除75.9)→47.2/79.9
//   理屈版複 逃寄せbeta0.20:      46.1/79.9(除74.7)→46.4/82.1
// 測定は後付け再構成1,262R・198形探索で選択バイアス大 (pm-lib参照)。
// 次の生成 (2026-12-26朝生成想定) から適用する日付ゲート。過去日・
// 公開済み・中止日 (12/24・25) は触らない。呼び出し側は
// applyGensenFukuKarame の後に呼ぶこと (本線複の候補組は差し替え前の
// 本線単から落とす測定定義のため、本関数内でも複の再選択を単の差し替え
// より先に行う)。旧形は prediction.stylePersonality.*.shadow* に影保存し
// 週次別集計⑱で判定する。再適用時は影の旧形を土台にして冪等にする。
// 本線複の portion は既存値 'karame' のまま (新しい区分値を足さない。
// 2026-12-24のアプリ取り込み事故の再発防止)。材料が無い形は fallback
// 記録で従来形のまま。
const STYLE_PERSONALITY_FROM = '2026-12-26';
export function applyStylePersonality(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < STYLE_PERSONALITY_FROM) return false;
  const normKey = (s) => String(s).replace(/→/g, '-').split('-').map(Number)
    .sort((a, b) => a - b).join('-');
  const prev = (p.stylePersonality && p.stylePersonality.applied) ? p.stylePersonality : null;
  const rec = {
    applied: false, form: 'style-personality-3forms', from: STYLE_PERSONALITY_FROM,
  };
  // 土台の本線単 (差し替え前)。再適用時は影を使う。
  const curTan = p.gensenPicks && p.gensenPicks.tanOrders ? p.gensenPicks.tanOrders.hit : null;
  const baseTan = (prev && prev.mainTan && prev.mainTan.applied &&
    Array.isArray(prev.mainTan.shadowTanOrders) && prev.mainTan.shadowTanOrders.length === 12)
    ? [...prev.mainTan.shadowTanOrders]
    : (Array.isArray(curTan) && curTan.length === 12 ? [...curTan] : null);
  // 本線複 (差し度beta0.2)。単の差し替えより先に、差し替え前の単の組から。
  {
    const shadow = (prev && prev.mainFuku && Array.isArray(prev.mainFuku.shadowFukuSets) &&
      prev.mainFuku.shadowFukuSets.length === 4)
      ? [...prev.mainFuku.shadowFukuSets]
      : (p.gensenFukuKarame && p.gensenFukuKarame.main && p.gensenFukuKarame.main.applied &&
          Array.isArray(p.gensenFukuKarame.main.fukuSets) && p.gensenFukuKarame.main.fukuSets.length === 4)
        ? [...p.gensenFukuKarame.main.fukuSets]
        : (p.gensenPicks && Array.isArray(p.gensenPicks.fukuSets) && p.gensenPicks.fukuSets.length === 4 &&
            p.gensenPicks.fukuSets.every((s) => s && typeof s.key === 'string'))
          ? p.gensenPicks.fukuSets.map((s) => normKey(s.key)) : null;
    const built = (baseTan && shadow) ? styleMainFukuSashi(baseTan, race.riders) : null;
    if (built) {
      p.gensenPicks.fukuSets = built.map((key) => ({ key, portion: 'karame' }));
      rec.mainFuku = { applied: true, form: 'style-sashi-beta0.2-fuku4', fukuSets: built, shadowFukuSets: shadow };
      rec.applied = true;
    } else {
      rec.mainFuku = { applied: false, form: 'style-sashi-beta0.2-fuku4', fallback: 'gensen-unavailable', shadowFukuSets: shadow };
    }
  }
  // 理屈版複 (逃寄せbeta0.20)
  {
    const tan = Array.isArray(p.gensenTanRikutsu) && p.gensenTanRikutsu.length === 12
      ? p.gensenTanRikutsu : null;
    const shadow = (prev && prev.rikutsuFuku && Array.isArray(prev.rikutsuFuku.shadowFukuSets) &&
      prev.rikutsuFuku.shadowFukuSets.length === 4)
      ? [...prev.rikutsuFuku.shadowFukuSets]
      : (p.gensenFukuKarame && p.gensenFukuKarame.rikutsu && p.gensenFukuKarame.rikutsu.applied &&
          Array.isArray(p.gensenFukuKarame.rikutsu.fukuSets) && p.gensenFukuKarame.rikutsu.fukuSets.length === 4)
        ? [...p.gensenFukuKarame.rikutsu.fukuSets]
        : (Array.isArray(p.gensenFukuRikutsu) && p.gensenFukuRikutsu.length === 4)
          ? p.gensenFukuRikutsu.map(normKey) : null;
    const built = (tan && shadow) ? styleRikutsuFukuNige(tan, race.riders) : null;
    if (built) {
      p.gensenFukuRikutsu = built.fukuSets;
      rec.rikutsuFuku = {
        applied: true, form: 'style-nige-boost-beta0.20-fuku4', axis: built.axis,
        fukuSets: built.fukuSets, shadowFukuSets: shadow,
      };
      rec.applied = true;
    } else {
      rec.rikutsuFuku = { applied: false, form: 'style-nige-boost-beta0.20-fuku4', fallback: 'rikutsu-gensen-unavailable', shadowFukuSets: shadow };
    }
  }
  // 本線単 (逃揺れ幅gamma0.4 差替1)
  {
    const built = baseTan ? styleMainTanSwap1(baseTan, race.riders) : null;
    if (built) {
      p.gensenPicks.tanOrders.hit = built.picks;
      rec.mainTan = {
        applied: true, form: 'style-nige-var-gamma0.4-swap1',
        removed: built.removed, added: built.added, shadowTanOrders: baseTan,
      };
      rec.applied = true;
    } else {
      rec.mainTan = { applied: false, form: 'style-nige-var-gamma0.4-swap1', fallback: 'gensen-unavailable', shadowTanOrders: baseTan };
    }
  }
  p.stylePersonality = rec;
  return rec.applied;
}

// パターン組保証の上がる形2つ 本番適用 (2026-12-27 ユーザー指示「上がる
// 形を次の生成から入れる」、確認済み範囲は下記2形のみ。理屈版複の形は
// 提示していないので入れない。単12点・複4点不変):
//   厳選（目安2位）版単 常時 パターン組の最良順列1点保証差替:
//     37.1/83.4(除79.2)→38.3/86.4(除84.4)
//   本線複 常時 パターン組差替2:
//     47.4/80.3(除78.8)→48.9/82.8(除81.1)
// 測定は後付け再構成1,276R・549形探索で選択バイアス大 (pm-lib参照)。
// 次の生成 (2026-12-28朝生成想定) から適用する日付ゲート。過去日・
// 公開済みは触らない。呼び出し側は applyGensenMeyasu2 (9車差し替え
// 込みの厳選版単が土台) と applyStylePersonality (脚質形の本線複が
// 土台) の後に呼ぶこと。旧形は prediction.patternGuarantee.*.shadow*
// に影保存し週次別集計⑲で判定する。再適用時は、現在値が記録の新形と
// 一致する場合だけ影を土台にして冪等にし、土台が作り直されていたら
// 現在値を土台にする。本線複の portion は既存値 'karame' のまま
// (新しい区分値を足さない。2026-12-24のアプリ取り込み事故の再発防止)。
// 材料が無い形は fallback 記録で従来形のまま。
const PATTERN_GUARANTEE_FROM = '2026-12-28';
export function applyPatternGuarantee(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < PATTERN_GUARANTEE_FROM) return false;
  const normKey = (s) => String(s).replace(/→/g, '-').split('-').map(Number)
    .sort((a, b) => a - b).join('-');
  let sim = null;
  try { sim = gensenScenarioSim(race); } catch { sim = null; }
  const prev = (p.patternGuarantee && p.patternGuarantee.applied) ? p.patternGuarantee : null;
  const rec = {
    applied: false, form: 'pattern-set-guarantee-2forms', from: PATTERN_GUARANTEE_FROM,
  };
  // 厳選（目安2位）版単 (パターン組の最良順列1点保証差替)
  {
    const gm = p.gensenMeyasu2;
    const cur = (gm && gm.applied && Array.isArray(gm.tanOrders) && gm.tanOrders.length === 12)
      ? gm.tanOrders : null;
    const prevRec = (prev && prev.meyasu2Tan && prev.meyasu2Tan.applied) ? prev.meyasu2Tan : null;
    const base = (prevRec && cur && Array.isArray(prevRec.tanOrders) &&
      JSON.stringify(cur) === JSON.stringify(prevRec.tanOrders) &&
      Array.isArray(prevRec.shadowTanOrders) && prevRec.shadowTanOrders.length === 12)
      ? [...prevRec.shadowTanOrders]
      : (cur ? [...cur] : null);
    const built = (base && sim) ? patternTopBestPermSwap1(base, race.riders, sim) : null;
    if (built) {
      gm.tanOrders = built.picks;
      rec.meyasu2Tan = {
        applied: true, form: 'pattern-top-best-perm-swap1',
        tanOrders: built.picks, removed: built.removed, added: built.added,
        shadowTanOrders: base,
      };
      rec.applied = true;
    } else {
      rec.meyasu2Tan = {
        applied: false, form: 'pattern-top-best-perm-swap1',
        fallback: sim ? 'gensen-meyasu2-unavailable' : 'sim-unavailable',
        shadowTanOrders: base,
      };
    }
  }
  // 本線複 (パターン組差替2)
  {
    const curSets = (p.gensenPicks && Array.isArray(p.gensenPicks.fukuSets) &&
      p.gensenPicks.fukuSets.length === 4 &&
      p.gensenPicks.fukuSets.every((s) => s && typeof s.key === 'string'))
      ? p.gensenPicks.fukuSets.map((s) => normKey(s.key)) : null;
    const prevRec = (prev && prev.mainFuku && prev.mainFuku.applied) ? prev.mainFuku : null;
    const base = (prevRec && curSets && Array.isArray(prevRec.fukuSets) &&
      JSON.stringify(curSets) === JSON.stringify(prevRec.fukuSets) &&
      Array.isArray(prevRec.shadowFukuSets) && prevRec.shadowFukuSets.length === 4)
      ? [...prevRec.shadowFukuSets]
      : curSets;
    const built = (base && sim) ? patternTopFukuSwap2(base, race.riders, sim) : null;
    if (built) {
      p.gensenPicks.fukuSets = built.fukuSets.map((key) => ({ key, portion: 'karame' }));
      rec.mainFuku = {
        applied: true, form: 'pattern-top-fuku-swap2',
        fukuSets: built.fukuSets, removed: built.removed, added: built.added,
        shadowFukuSets: base,
      };
      rec.applied = true;
    } else {
      rec.mainFuku = {
        applied: false, form: 'pattern-top-fuku-swap2',
        fallback: sim ? 'gensen-unavailable' : 'sim-unavailable',
        shadowFukuSets: base,
      };
    }
  }
  p.patternGuarantee = rec;
  return rec.applied;
}

// 薄め差し替え2形 本番適用 (2026-12-27 ユーザー指示「明日から適用」。
// 単12点・複4点不変):
//   理屈版単 常時 lowPatThin 省=lowSup 差替2:
//     40.9/79.6(除77.7)→41.5/87.3(除85.1)
//   厳選（目安2位）版複 上位2計>=60 lowPatTop 省=lowSup 差替1:
//     47.7/83.3(除81.1)→49.0/88.8(除86.6)
// 測定は後付け再構成1,276R・3,024形探索で選択バイアス非常に大
// (pm-lib参照)。2026-12-28朝生成分から適用する日付ゲート。過去日・
// 公開済みは触らない。呼び出し側は applyPatternGuarantee の後に呼ぶ
// こと (保証形適用後の状態を影に保存する)。旧形は
// prediction.thinReturn.*.shadow* に影保存し週次別集計⑳で判定する。
// 再適用時は、現在値が記録の新形と一致する場合だけ影を土台にして
// 冪等にし、土台が作り直されていたら現在値を土台にする。新しい
// 区分値は足さない。材料が無い形・条件を満たさない形は fallback
// 記録で従来形のまま。
const THIN_RETURN_FROM = '2026-12-28';
export function applyThinReturn(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < THIN_RETURN_FROM) return false;
  let sim = null;
  try { sim = gensenScenarioSim(race); } catch { sim = null; }
  const prev = (p.thinReturn && p.thinReturn.applied) ? p.thinReturn : null;
  const rec = {
    applied: false, form: 'thin-return-2forms', from: THIN_RETURN_FROM,
  };
  // 理屈版単 (lowPatThin・lowSup省き差替2)
  {
    const cur = (Array.isArray(p.gensenTanRikutsu) && p.gensenTanRikutsu.length === 12)
      ? p.gensenTanRikutsu : null;
    const prevRec = (prev && prev.rikutsuTan && prev.rikutsuTan.applied) ? prev.rikutsuTan : null;
    const base = (prevRec && cur && Array.isArray(prevRec.tanOrders) &&
      JSON.stringify(cur) === JSON.stringify(prevRec.tanOrders) &&
      Array.isArray(prevRec.shadowTanOrders) && prevRec.shadowTanOrders.length === 12)
      ? [...prevRec.shadowTanOrders]
      : (cur ? [...cur] : null);
    const built = (base && sim) ? thinRikutsuTanSwap2(base, race.riders, sim) : null;
    if (built) {
      p.gensenTanRikutsu = built.picks;
      rec.rikutsuTan = {
        applied: true, form: 'lowpat-thin-lowsup-swap2',
        tanOrders: built.picks, removed: built.removed, added: built.added,
        shadowTanOrders: base,
      };
      rec.applied = true;
    } else {
      rec.rikutsuTan = {
        applied: false, form: 'lowpat-thin-lowsup-swap2',
        fallback: sim ? 'rikutsu-gensen-unavailable' : 'sim-unavailable',
        shadowTanOrders: base,
      };
    }
  }
  // 厳選（目安2位）版複 (上位2計>=60・lowPatTop・lowSup省き差替1)
  {
    const gm = p.gensenMeyasu2;
    const cur = (gm && gm.applied && Array.isArray(gm.fukuSets) && gm.fukuSets.length === 4)
      ? gm.fukuSets : null;
    const prevRec = (prev && prev.meyasu2Fuku && prev.meyasu2Fuku.applied) ? prev.meyasu2Fuku : null;
    const base = (prevRec && cur && Array.isArray(prevRec.fukuSets) &&
      JSON.stringify(cur) === JSON.stringify(prevRec.fukuSets) &&
      Array.isArray(prevRec.shadowFukuSets) && prevRec.shadowFukuSets.length === 4)
      ? [...prevRec.shadowFukuSets]
      : (cur ? [...cur] : null);
    const built = (base && sim) ? thinMeyasu2FukuSwap1(base, race.riders, sim) : null;
    if (built && built.condition) {
      gm.fukuSets = built.fukuSets;
      rec.meyasu2Fuku = {
        applied: true, form: 'top2ge60-lowpat-top-lowsup-swap1',
        fukuSets: built.fukuSets, removed: built.removed, added: built.added,
        shadowFukuSets: base, top2: built.top2,
      };
      rec.applied = true;
    } else {
      rec.meyasu2Fuku = {
        applied: false, form: 'top2ge60-lowpat-top-lowsup-swap1',
        fallback: !sim ? 'sim-unavailable'
          : !base ? 'gensen-meyasu2-unavailable' : 'top2-lt60',
        shadowFukuSets: base, top2: built ? built.top2 : null,
      };
    }
  }
  p.thinReturn = rec;
  return rec.applied;
}

// 本線単 均衡指数<2パターン差替2 本番適用 (2026-12-28 ユーザー指示
// 「本線単の均衡<2パターン差替2を次の生成から入れる」。単12点不変):
//   均衡指数<2のときだけ、パターン最良順列2点を素PL最弱2点と差替:
//     39.2/81.3(除79.4)→40.7/84.4(除82.5)、万車券的中17→19R
// 測定は後付け再構成1,276R・627形探索で選択バイアス大 (pm-lib参照)。
// 次の生成 (2026-12-29朝生成想定) から適用する日付ゲート。今日分・
// 過去日・公開済みは触らない。土台は脚質差替後の本線単のため、
// 呼び出し側は applyStylePersonality / applyPatternGuarantee /
// applyThinReturn の後に呼ぶこと (影にはそれら適用後の状態が残る)。
// 旧形は prediction.mainPatternTan.shadowTanOrders に影保存し週次
// 別集計㉑で判定する。再適用時は、現在値が記録の新形と一致する場合
// だけ影を土台にして冪等にし、土台が作り直されていたら現在値を
// 土台にする。均衡指数は prediction.balance の先頭数値 (測定と同じ
// parseFloat)。条件を満たさない・材料が無い場合は fallback 記録で
// 従来形のまま。新しい区分値は足さない。
const MAIN_PATTERN_TAN_FROM = '2026-12-29';
export function applyMainPatternTan(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < MAIN_PATTERN_TAN_FROM) return false;
  let sim = null;
  try { sim = gensenScenarioSim(race); } catch { sim = null; }
  const balance = parseFloat(p.balance) || 0;
  const cur = (p.gensenPicks && p.gensenPicks.tanOrders &&
    Array.isArray(p.gensenPicks.tanOrders.hit) && p.gensenPicks.tanOrders.hit.length === 12)
    ? p.gensenPicks.tanOrders.hit : null;
  const prev = (p.mainPatternTan && p.mainPatternTan.applied) ? p.mainPatternTan : null;
  const base = (prev && cur && Array.isArray(prev.tanOrders) &&
    JSON.stringify(cur) === JSON.stringify(prev.tanOrders) &&
    Array.isArray(prev.shadowTanOrders) && prev.shadowTanOrders.length === 12)
    ? [...prev.shadowTanOrders]
    : (cur ? [...cur] : null);
  const rec = {
    applied: false, form: 'balance-lt2-pattern-best-perm-swap2',
    from: MAIN_PATTERN_TAN_FROM, balance, shadowTanOrders: base,
  };
  if (balance >= 2) {
    rec.fallback = 'balance-ge2';
  } else {
    const built = (base && sim) ? patternMainTanSwap2(base, race.riders, sim) : null;
    if (built) {
      p.gensenPicks.tanOrders.hit = built.picks;
      rec.applied = true;
      rec.tanOrders = built.picks;
      rec.removed = built.removed;
      rec.added = built.added;
    } else {
      rec.fallback = sim ? 'gensen-unavailable' : 'sim-unavailable';
    }
  }
  p.mainPatternTan = rec;
  return rec.applied;
}

// 本線単 軸1・2着位置差替 【保留中・本番適用しない】
// 2026-12-29、選択肢タップを受けて12/30生成から入れる形にしたが、
// ユーザー指摘「まだ変えるとは言ってない」「いいけど、必ず確認
// じゃなかった？」により同日保留に戻した。構成変更は数字提示→
// ユーザーの言葉での判断が必須で、タップは承認ではない。再開は
// 数字を提示してユーザーの言葉で判断をもらってから、日付ゲートを
// 設定し直すこと。それまで MAIN_AXIS_TAN_FROM=null で適用されない。
// (単12点不変の形自体は測定済みとしてコードを残す):
//   軸=競走得点1位 (欠車除外、同点は車番小さい方) が1・2着位置に
//   無い点を外し、軸が1・2着位置にある順列の素PL上位で補う
//   (平均差替1.84点): 33.6/67.3(除66.1)→35.0/71.3(除69.6)
// 測定は凍結1,535R・約55形探索で選択バイアスあり (pm-lib参照)。
// 日付ゲートは保留のため無効 (null)。今日分・過去日・公開済みは
// 触らない。土台は本線単パターン差替2適用後の
// 本線単のため、呼び出し側は applyStylePersonality /
// applyPatternGuarantee / applyThinReturn / applyMainPatternTan の
// 後に呼ぶこと (影にはそれら適用後の状態が残る)。旧形は
// prediction.mainAxisTan.shadowTanOrders に影保存し週次別集計㉓で
// 判定する。再適用時は、現在値が記録の新形と一致する場合だけ影を
// 土台にして冪等にし、土台が作り直されていたら現在値を土台にする。
// 材料が無い場合は fallback 記録で従来形のまま。新しい区分値は
// 足さない。
const MAIN_AXIS_TAN_FROM = null; // 保留中 (2026-12-29 ユーザー指摘により無効化)
export function applyMainAxisTan(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (!MAIN_AXIS_TAN_FROM || typeof dateStr !== 'string' || dateStr < MAIN_AXIS_TAN_FROM) return false;
  const cur = (p.gensenPicks && p.gensenPicks.tanOrders &&
    Array.isArray(p.gensenPicks.tanOrders.hit) && p.gensenPicks.tanOrders.hit.length === 12)
    ? p.gensenPicks.tanOrders.hit : null;
  const prev = (p.mainAxisTan && p.mainAxisTan.applied) ? p.mainAxisTan : null;
  const base = (prev && cur && Array.isArray(prev.tanOrders) &&
    JSON.stringify(cur) === JSON.stringify(prev.tanOrders) &&
    Array.isArray(prev.shadowTanOrders) && prev.shadowTanOrders.length === 12)
    ? [...prev.shadowTanOrders]
    : (cur ? [...cur] : null);
  const scratchedNums = (Array.isArray(race.scratched) ? race.scratched : [])
    .map((x) => x && x.num).filter((n) => typeof n === 'number');
  const built = base ? axisMainTanSwap12(base, race.riders, scratchedNums) : null;
  const rec = {
    applied: false, form: 'tokuten-axis-pos12-swap',
    from: MAIN_AXIS_TAN_FROM, axis: built ? built.axis : null,
    shadowTanOrders: base,
  };
  if (built) {
    p.gensenPicks.tanOrders.hit = built.picks;
    rec.applied = true;
    rec.tanOrders = built.picks;
    rec.removed = built.removed;
    rec.added = built.added;
  } else {
    rec.fallback = base ? 'riders-unavailable' : 'gensen-unavailable';
  }
  p.mainAxisTan = rec;
  return rec.applied;
}

// 開催最終日切替 本番適用 (2026-12-28 ユーザー指示「今からの分を
// 切り替える」。単12点不変):
//   開催最終日のレースだけ、厳選（目安2位）版単12点を理屈版単12点
//   (薄め差替適用後の現在値) に切り替える。厳選版複・理屈版・本線は
//   従来どおり。
// 測定 (theory-set/keirin-environment-20261228): 目安2位版導入後391R
// で 39.6/72.3→41.4/85.0 (最大除外67.7→80.0)、両半分とも両方上。
// ただし最終日部分は73Rと小さく、条件は今日の悪さを見てから選んだ
// 選択バイアスがある。影で判定する前提の本番適用 (ユーザー指示)。
// 最終日判定は呼び出し側が info で渡す: 翌日の出走表一覧に同場が
// 無ければ最終日 (朝生成時点で判定可能)。限界: 翌日に同場で別開催が
// 始まる場合は最終日でも切り替わらず、翌日一覧が取れない場合は
// 切り替えない (fallback='determination-unavailable')。
// 日付ゲート2026-12-28。今日の未発走分から適用し、発走済み・過去日・
// 公開済みは呼び出し側で触らない。旧形 (目安2位版単) は
// prediction.finalDaySwitch.shadowTanOrders に影保存し週次別集計㉒で
// 判定する。再適用時は現在値が記録の新形と一致する場合だけ影を土台
// にして冪等にし、土台が作り直されていたら現在値を土台にする。
// 新しい区分値は足さない。呼び出し側は applyPatternGuarantee /
// applyThinReturn の後に呼ぶこと (影にはそれら適用後の目安2位版単、
// 新形には薄め適用後の理屈版単が残る)。
const FINAL_DAY_SWITCH_FROM = '2026-12-28';
export function applyFinalDaySwitch(race, dateStr = null, info = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < FINAL_DAY_SWITCH_FROM) return false;
  const gm = p.gensenMeyasu2;
  const cur = (gm && gm.applied && Array.isArray(gm.tanOrders) && gm.tanOrders.length === 12)
    ? gm.tanOrders : null;
  const rik = (Array.isArray(p.gensenTanRikutsu) && p.gensenTanRikutsu.length === 12)
    ? p.gensenTanRikutsu : null;
  const prev = (p.finalDaySwitch && p.finalDaySwitch.applied) ? p.finalDaySwitch : null;
  const base = (prev && cur && Array.isArray(prev.tanOrders) &&
    JSON.stringify(cur) === JSON.stringify(prev.tanOrders) &&
    Array.isArray(prev.shadowTanOrders) && prev.shadowTanOrders.length === 12)
    ? [...prev.shadowTanOrders]
    : (cur ? [...cur] : null);
  const isFinalDay = info && typeof info.isFinalDay === 'boolean' ? info.isFinalDay : null;
  const rec = {
    applied: false, form: 'final-day-meyasu2-to-rikutsu-tan',
    from: FINAL_DAY_SWITCH_FROM, isFinalDay,
    meetingDay: info && Number.isFinite(info.meetingDay) ? info.meetingDay : null,
    determination: info && typeof info.determination === 'string' ? info.determination : null,
    shadowTanOrders: base,
  };
  if (prev && cur && JSON.stringify(cur) === JSON.stringify(prev.tanOrders)) {
    // 適用済みで現在値も新形のまま: 判定が後から変わっても戻さない
    rec.applied = true;
    rec.tanOrders = [...cur];
    rec.isFinalDay = true;
  } else if (isFinalDay === null) {
    rec.fallback = 'determination-unavailable';
  } else if (!isFinalDay) {
    rec.fallback = 'not-final-day';
  } else if (!cur || !rik) {
    rec.fallback = !cur ? 'gensen-meyasu2-unavailable' : 'rikutsu-gensen-unavailable';
  } else {
    gm.tanOrders = [...rik];
    rec.applied = true;
    rec.tanOrders = [...rik];
  }
  p.finalDaySwitch = rec;
  return rec.applied;
}

// 厳選（目安2位）版単 番手1着差替2 本番適用 (2026-12-29 ユーザー指示
// 「いれる今から」。単12点不変):
//   厳選版単の素PL最弱2点を、番手が1着位置にある順列の素PL上位2点
//   (「番手補充」表示) と差し替える: 499Rで 37.5/67.8(除63.5)→
//   38.7/69.9(除65.6)、両半分とも両方上、厳密ゲート通過
//   (pm-lib参照。約51形探索で選択バイアスあり)。
// 日付ゲート2026-12-29。今日の未発走分から適用し、発走済み・過去日・
// 公開済みは呼び出し側で触らない。土台は最終日切替適用後の厳選版単
// (測定が公開買い目基準のため、最終日は理屈版単に重なる)。呼び出し側は
// applyPatternGuarantee / applyThinReturn / applyFinalDaySwitch の後に
// 呼ぶこと。旧形は prediction.meyasu2BanteTan.shadowTanOrders に影保存
// し週次別集計㉔で判定する。再適用時は現在値が記録の新形と一致する
// 場合だけ影を土台にして冪等にし、土台が作り直されていたら現在値を
// 土台にする。新しい区分値は足さない。
const MEYASU2_BANTE_TAN_FROM = '2026-12-29';
export function applyMeyasu2BanteTan(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < MEYASU2_BANTE_TAN_FROM) return false;
  const gm = p.gensenMeyasu2;
  const cur = (gm && gm.applied && Array.isArray(gm.tanOrders) && gm.tanOrders.length === 12)
    ? gm.tanOrders : null;
  const prev = (p.meyasu2BanteTan && p.meyasu2BanteTan.applied) ? p.meyasu2BanteTan : null;
  const base = (prev && cur && Array.isArray(prev.tanOrders) &&
    JSON.stringify(cur) === JSON.stringify(prev.tanOrders) &&
    Array.isArray(prev.shadowTanOrders) && prev.shadowTanOrders.length === 12)
    ? [...prev.shadowTanOrders]
    : (cur ? [...cur] : null);
  const built = base ? meyasu2BanteTanSwap2(base, race.riders, race.lineup) : null;
  const rec = {
    applied: false, form: 'bante-first-plainpl-swap2',
    from: MEYASU2_BANTE_TAN_FROM, shadowTanOrders: base,
  };
  if (built) {
    gm.tanOrders = built.picks;
    rec.applied = true;
    rec.tanOrders = built.picks;
    rec.removed = built.removed;
    rec.added = built.added;
  } else {
    rec.fallback = base ? 'lineup-unavailable' : 'gensen-meyasu2-unavailable';
  }
  p.meyasu2BanteTan = rec;
  return rec.applied;
}

// 先頭→番手差替4形 本番適用 (2026-12-29 ユーザー指示。無料、単12・
// 複4不変):
//   本線単・厳選（目安2位）版単・理屈版単: 1-2着同線でない最弱2点を
//     先頭→番手順列の素PL上位2点 (「ライン補充」表示) と差替。
//     本線33.7/67.9→39.1/75.1 (1,541R)、厳選37.5/67.8→42.1/77.4
//     (499R)、理屈42.7/70.7→44.5/80.3 (503R)。
//   本線複: 同線ペアを含まない最弱1組を3人同線組の素PL上位1組と
//     差替。43.4/74.7→46.9/79.3 (1,541R)。
// 測定は45形探索で選択バイアスあり、厳密ゲート通過 (pm-lib参照)。
// 日付ゲート2026-12-29。今日の未発走分から適用し、発走済み・過去日・
// 公開済みは呼び出し側で触らない。呼び出し側は既存の最終段
// (patternGuarantee→thinReturn→mainPatternTan→mainAxisTan(保留)→
// finalDaySwitch→meyasu2BanteTan) の後に呼ぶこと。
// 厳選版単の重なり整理: 番手1着差替との二重差替は回収が下がるため
// (pm-lib参照)、土台は番手差替前の厳選版単
// (meyasu2BanteTan.shadowTanOrders。現在値が番手形のとき) にして
// 先頭→番手形が番手形を置き換える。番手差替の記録自体は消さない。
// 記録は prediction.lineDecision の1記録に4形
// (mainTan/meyasu2Tan/rikutsuTan/mainFuku) を入れ、各形に
// applied/form/tanOrders|fukuSets/baseTanOrders|baseFukuSets
// (差替の土台)/shadowTanOrders|shadowFukuSets (置き換え前の現在形。
// 厳選版単は番手形、他は土台と同一)/removed/added を保存する。
// 旧形影は週次別集計㉕で判定する (厳選版単は影=番手形のため
// 番手形からの増分も判定できる)。
// 再適用時は、現在値が記録の新形・影・土台のいずれかと一致すれば
// 記録の土台・影を使って冪等に再構築し、土台が作り直されていたら
// 現在値を土台にする (厳選版単は番手形なら番手差替前の形が土台)。
// 材料が無い形 (並びなし・全員単騎・版が無い等) は fallback 記録で
// 従来形のまま。本線複の portion は既存値 'karame' のまま (新しい
// 区分値を足さない)。
const LINE_DECISION_FROM = '2026-12-29';
export function applyLineDecision(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < LINE_DECISION_FROM) return false;
  const eq = (a, b) => Array.isArray(a) && Array.isArray(b) &&
    JSON.stringify(a) === JSON.stringify(b);
  const prev = (p.lineDecision && typeof p.lineDecision === 'object')
    ? p.lineDecision : null;
  const rec = {
    applied: false, form: 'line-decision-4forms', from: LINE_DECISION_FROM,
  };
  // 単3形共通: cur=現在値、prevPart=前回記録、banteShadow=厳選版単で
  // 現在値が番手形のときの番手差替前の形 (それ以外は null)。
  const buildTan = (key, cur, fallbackCur, banteShadow = null) => {
    const form = 'leader-bante-plainpl-swap2';
    const prevPart = (prev && prev[key] && prev[key].applied) ? prev[key] : null;
    let base = null, shadow = null;
    if (prevPart && cur && (eq(cur, prevPart.tanOrders) ||
        eq(cur, prevPart.shadowTanOrders) || eq(cur, prevPart.baseTanOrders)) &&
        Array.isArray(prevPart.baseTanOrders) && prevPart.baseTanOrders.length === 12 &&
        Array.isArray(prevPart.shadowTanOrders) && prevPart.shadowTanOrders.length === 12) {
      base = [...prevPart.baseTanOrders];
      shadow = [...prevPart.shadowTanOrders];
    } else if (cur) {
      base = banteShadow ? [...banteShadow] : [...cur];
      shadow = [...cur];
    }
    const built = base ? lineLeaderBanteTanSwap2(base, race.riders, race.lineup) : null;
    if (!built) {
      // 材料が消えても、現在値が記録の新形のままなら記録を落とさない
      if (prevPart && cur && eq(cur, prevPart.tanOrders)) return { part: prevPart, picks: null };
      return {
        part: {
          applied: false, form,
          fallback: cur ? 'lineup-unavailable' : fallbackCur,
          baseTanOrders: base, shadowTanOrders: shadow,
        },
        picks: null,
      };
    }
    return {
      part: {
        applied: true, form, tanOrders: built.picks,
        baseTanOrders: base, shadowTanOrders: shadow,
        removed: built.removed, added: built.added,
      },
      picks: built.picks,
    };
  };
  // 本線単
  {
    const cur = (p.gensenPicks && p.gensenPicks.tanOrders &&
      Array.isArray(p.gensenPicks.tanOrders.hit) &&
      p.gensenPicks.tanOrders.hit.length === 12)
      ? p.gensenPicks.tanOrders.hit : null;
    const { part, picks } = buildTan('mainTan', cur, 'gensen-unavailable');
    if (picks) p.gensenPicks.tanOrders.hit = picks;
    rec.mainTan = part;
    if (part.applied) rec.applied = true;
  }
  // 厳選（目安2位）版単 (番手形を置き換える。土台は番手差替前の形)
  {
    const gm = p.gensenMeyasu2;
    const cur = (gm && gm.applied && Array.isArray(gm.tanOrders) &&
      gm.tanOrders.length === 12) ? gm.tanOrders : null;
    const bt = (p.meyasu2BanteTan && p.meyasu2BanteTan.applied)
      ? p.meyasu2BanteTan : null;
    const banteShadow = (bt && cur && eq(cur, bt.tanOrders) &&
      Array.isArray(bt.shadowTanOrders) && bt.shadowTanOrders.length === 12)
      ? bt.shadowTanOrders : null;
    const { part, picks } = buildTan('meyasu2Tan', cur,
      'gensen-meyasu2-unavailable', banteShadow);
    if (picks) gm.tanOrders = picks;
    rec.meyasu2Tan = part;
    if (part.applied) rec.applied = true;
  }
  // 理屈版単
  {
    const cur = (Array.isArray(p.gensenTanRikutsu) &&
      p.gensenTanRikutsu.length === 12) ? p.gensenTanRikutsu : null;
    const { part, picks } = buildTan('rikutsuTan', cur, 'rikutsu-gensen-unavailable');
    if (picks) p.gensenTanRikutsu = picks;
    rec.rikutsuTan = part;
    if (part.applied) rec.applied = true;
  }
  // 本線複
  {
    const form = 'same-line3-plainpl-swap1';
    const normKey = (s) => String(s).replace(/→/g, '-').split('-').map(Number)
      .sort((a, b) => a - b).join('-');
    const cur = (p.gensenPicks && Array.isArray(p.gensenPicks.fukuSets) &&
      p.gensenPicks.fukuSets.length === 4 &&
      p.gensenPicks.fukuSets.every((s) => s && typeof s.key === 'string'))
      ? p.gensenPicks.fukuSets.map((s) => normKey(s.key)) : null;
    const prevPart = (prev && prev.mainFuku && prev.mainFuku.applied)
      ? prev.mainFuku : null;
    let base = null, shadow = null;
    if (prevPart && cur && (eq(cur, prevPart.fukuSets) ||
        eq(cur, prevPart.shadowFukuSets) || eq(cur, prevPart.baseFukuSets)) &&
        Array.isArray(prevPart.baseFukuSets) && prevPart.baseFukuSets.length === 4 &&
        Array.isArray(prevPart.shadowFukuSets) && prevPart.shadowFukuSets.length === 4) {
      base = [...prevPart.baseFukuSets];
      shadow = [...prevPart.shadowFukuSets];
    } else if (cur) {
      base = [...cur];
      shadow = [...cur];
    }
    const built = base ? lineSame3FukuSwap1(base, race.riders, race.lineup) : null;
    if (built) {
      p.gensenPicks.fukuSets = built.fukuSets.map((key) => ({ key, portion: 'karame' }));
      rec.mainFuku = {
        applied: true, form, fukuSets: built.fukuSets,
        baseFukuSets: base, shadowFukuSets: shadow,
        removed: built.removed, added: built.added,
      };
      rec.applied = true;
    } else if (prevPart && cur && eq(cur, prevPart.fukuSets)) {
      rec.mainFuku = prevPart;
      rec.applied = true;
    } else {
      rec.mainFuku = {
        applied: false, form,
        fallback: cur ? 'lineup-unavailable' : 'gensen-unavailable',
        baseFukuSets: base, shadowFukuSets: shadow,
      };
    }
  }
  p.lineDecision = rec;
  return rec.applied;
}

// 本線複 先頭+番手組差替1 本番適用 (2026-12-29 ユーザー指示
// 「さっきのと合わせて入れて」。無料、複4点不変):
//   先頭→番手差替4形 (lineDecision) 適用後の本線複の上に、
//   同線ペアを含まない最弱1組を先頭+番手を含む組の素PL上位1組
//   (「先頭番手組」表示) と差し替える: 1,541Rで
//   46.9/79.3(除77.9)→49.2/81.9(除80.5)、両半分両方上、
//   厳密ゲート通過 (pm-lib参照。29+12形探索で選択バイアスあり)。
// 日付ゲート2026-12-29。今日の未発走分から適用し、発走済み・
// 過去日・公開済みは呼び出し側で触らない。呼び出し側は
// applyLineDecision の後に呼ぶこと (土台はライン形の本線複)。
// 旧形は prediction.leaderBantePairFuku.shadowFukuSets に影保存
// し週次別集計㉖で判定する。再適用時は現在値が記録の新形・影・
// 土台のいずれかと一致すれば記録の土台・影を使って冪等に
// 再構築し、土台が作り直されていたら現在値を土台にする。
// 材料が無い場合は fallback 記録で従来形のまま。本線複の
// portion は既存値 'karame' のまま (新しい区分値を足さない)。
const LEADER_BANTE_PAIR_FUKU_FROM = '2026-12-29';
export function applyLeaderBantePairFuku(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < LEADER_BANTE_PAIR_FUKU_FROM) return false;
  const eq = (a, b) => Array.isArray(a) && Array.isArray(b) &&
    JSON.stringify(a) === JSON.stringify(b);
  const normKey = (s) => String(s).replace(/→/g, '-').split('-').map(Number)
    .sort((a, b) => a - b).join('-');
  const cur = (p.gensenPicks && Array.isArray(p.gensenPicks.fukuSets) &&
    p.gensenPicks.fukuSets.length === 4 &&
    p.gensenPicks.fukuSets.every((s) => s && typeof s.key === 'string'))
    ? p.gensenPicks.fukuSets.map((s) => normKey(s.key)) : null;
  const prev = (p.leaderBantePairFuku && p.leaderBantePairFuku.applied)
    ? p.leaderBantePairFuku : null;
  let base = null, shadow = null;
  if (prev && cur && (eq(cur, prev.fukuSets) ||
      eq(cur, prev.shadowFukuSets) || eq(cur, prev.baseFukuSets)) &&
      Array.isArray(prev.baseFukuSets) && prev.baseFukuSets.length === 4 &&
      Array.isArray(prev.shadowFukuSets) && prev.shadowFukuSets.length === 4) {
    base = [...prev.baseFukuSets];
    shadow = [...prev.shadowFukuSets];
  } else if (cur) {
    base = [...cur];
    shadow = [...cur];
  }
  const built = base ? leaderBantePairFukuSwap1(base, race.riders, race.lineup) : null;
  const rec = {
    applied: false, form: 'leader-bante-pair-fuku-swap1',
    from: LEADER_BANTE_PAIR_FUKU_FROM,
    baseFukuSets: base, shadowFukuSets: shadow,
  };
  if (built) {
    p.gensenPicks.fukuSets = built.fukuSets.map((key) => ({ key, portion: 'karame' }));
    rec.applied = true;
    rec.fukuSets = built.fukuSets;
    rec.removed = built.removed;
    rec.added = built.added;
  } else if (prev && cur && eq(cur, prev.fukuSets)) {
    // 材料が消えても、現在値が記録の新形のままなら記録を落とさない
    p.leaderBantePairFuku = prev;
    return true;
  } else {
    rec.fallback = cur ? 'lineup-unavailable' : 'gensen-unavailable';
  }
  p.leaderBantePairFuku = rec;
  return rec.applied;
}

// 拮抗時若いライン先頭→番手差替1 本番適用 (2026-12-29 ユーザー
// 指示「さっきのと合わせて入れて」。無料、単12点不変):
//   先頭→番手差替4形 (lineDecision) 適用後の本線単・厳選
//   （目安2位）版単の上に、先頭得点上位2ラインが拮抗し両先頭の
//   年齢差が5歳以上のレースだけ、1-2着同線でない最弱1点を
//   若いラインの先頭→番手順列 (「若ライン補充」表示) と
//   差し替える。本線単は拮抗<5で 39.1/75.1(除73.6)→
//   39.7/77.1(除75.7) (1,541R)、厳選版単は拮抗<3で
//   42.1/77.4→42.7/79.7 (499R)。両半分両方上・厳密ゲート通過
//   (pm-lib参照。112形+対照探索で選択バイアスあり)。
// 日付ゲート2026-12-29。今日の未発走分から適用し、発走済み・
// 過去日・公開済みは呼び出し側で触らない。呼び出し側は
// applyLineDecision の後に呼ぶこと (最終日切替→番手差替→
// ライン差替の順序はそのまま。厳選版単の土台はライン形)。
// 記録は prediction.youngLineTan の1記録に2形 (mainTan /
// meyasu2Tan) を入れ、各形に applied/form/threshold/condition/
// tokDiff/ageDiff/youngLine/tanOrders/baseTanOrders/
// shadowTanOrders/removed/added を保存する。条件不成立は
// fallback='condition-not-met' で従来形のまま。旧形影は
// 週次別集計㉗で判定する。再適用時は現在値が記録の新形・影・
// 土台のいずれかと一致すれば記録の土台・影を使って冪等に
// 再構築し、土台が作り直されていたら現在値を土台にする。
// 新しい区分値は足さない。
const YOUNG_LINE_TAN_FROM = '2026-12-29';
export function applyYoungLineTan(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < YOUNG_LINE_TAN_FROM) return false;
  const eq = (a, b) => Array.isArray(a) && Array.isArray(b) &&
    JSON.stringify(a) === JSON.stringify(b);
  const prev = (p.youngLineTan && typeof p.youngLineTan === 'object')
    ? p.youngLineTan : null;
  const rec = {
    applied: false, form: 'young-line-leader-bante-swap1',
    from: YOUNG_LINE_TAN_FROM,
  };
  const buildTan = (key, cur, fallbackCur, threshold) => {
    const form = 'young-line-leader-bante-swap1';
    const prevPart = (prev && prev[key] && prev[key].applied) ? prev[key] : null;
    let base = null, shadow = null;
    if (prevPart && cur && (eq(cur, prevPart.tanOrders) ||
        eq(cur, prevPart.shadowTanOrders) || eq(cur, prevPart.baseTanOrders)) &&
        Array.isArray(prevPart.baseTanOrders) && prevPart.baseTanOrders.length === 12 &&
        Array.isArray(prevPart.shadowTanOrders) && prevPart.shadowTanOrders.length === 12) {
      base = [...prevPart.baseTanOrders];
      shadow = [...prevPart.shadowTanOrders];
    } else if (cur) {
      base = [...cur];
      shadow = [...cur];
    }
    const built = base
      ? youngLineLeaderBanteTanSwap1(base, race.riders, race.lineup, threshold)
      : null;
    if (!built) {
      if (prevPart && cur && eq(cur, prevPart.tanOrders)) return { part: prevPart, picks: null };
      return {
        part: {
          applied: false, form, threshold, condition: false,
          fallback: cur ? 'lineup-unavailable' : fallbackCur,
          baseTanOrders: base, shadowTanOrders: shadow,
        },
        picks: null,
      };
    }
    if (!built.condition) {
      return {
        part: {
          applied: false, form, threshold, condition: false,
          fallback: 'condition-not-met',
          tokDiff: built.tokDiff, ageDiff: built.ageDiff,
          baseTanOrders: base, shadowTanOrders: shadow,
        },
        picks: null,
      };
    }
    return {
      part: {
        applied: true, form, threshold, condition: true,
        tokDiff: built.tokDiff, ageDiff: built.ageDiff,
        youngLine: built.youngLine, tanOrders: built.picks,
        baseTanOrders: base, shadowTanOrders: shadow,
        removed: built.removed, added: built.added,
      },
      picks: built.picks,
    };
  };
  // 本線単 (拮抗<5)
  {
    const cur = (p.gensenPicks && p.gensenPicks.tanOrders &&
      Array.isArray(p.gensenPicks.tanOrders.hit) &&
      p.gensenPicks.tanOrders.hit.length === 12)
      ? p.gensenPicks.tanOrders.hit : null;
    const { part, picks } = buildTan('mainTan', cur, 'gensen-unavailable', 5);
    if (picks) p.gensenPicks.tanOrders.hit = picks;
    rec.mainTan = part;
    if (part.applied) rec.applied = true;
  }
  // 厳選（目安2位）版単 (拮抗<3)
  {
    const gm = p.gensenMeyasu2;
    const cur = (gm && gm.applied && Array.isArray(gm.tanOrders) &&
      gm.tanOrders.length === 12) ? gm.tanOrders : null;
    const { part, picks } = buildTan('meyasu2Tan', cur,
      'gensen-meyasu2-unavailable', 3);
    if (picks) gm.tanOrders = picks;
    rec.meyasu2Tan = part;
    if (part.applied) rec.applied = true;
  }
  p.youngLineTan = rec;
  return rec.applied;
}

// 直感力版の本番適用 (2026-12-29 ユーザー指示「3つの想定の展開
// パターんで新しいキャラ予想を増やして」): B回数上位3車の3想定で
// 組む追加版 (定義・測定は pm-lib buildTenkai のコメント)。
// 2026-12-29の未発走レースから適用し、発走済み・過去日は呼び出し側/
// 日付ゲートで触らない。既存版の買い目は変更しない。並びが無く
// 構築できない場合は fallback 記録にし、並び補完後の後付け構築
// (late-build-lib) で追加する。同じ入力では同じ出力 (冪等)。
const TENKAI_FROM = '2026-12-29';
export function applyTenkai(race, dateStr = null) {
  const p = race && race.prediction;
  if (!p) return false;
  if (typeof dateStr !== 'string' || dateStr < TENKAI_FROM) return false;
  const built = buildTenkai(race.riders, race.lineup);
  if (!built) {
    p.tenkai = {
      applied: false, form: 'tenkai-b123-headTop2-boost2-condalloc+fuku4',
      fallback: 'lineup-unavailable', from: TENKAI_FROM,
    };
    return false;
  }
  p.tenkai = {
    applied: true, form: 'tenkai-b123-headTop2-boost2-condalloc+fuku4',
    heads: built.heads, bCounts: built.bCounts, partners: built.partners,
    alloc: built.alloc, tanOrders: built.tanOrders, fukuSets: built.fukuSets,
    from: TENKAI_FROM,
  };
  return true;
}

// 最終形態版 (2026-12-30 ユーザー指示「混ぜた最終形態を5個目に作って
// 過去の反映も」): 既存4版 (現行/厳選（目安2位）/理屈/直感力) の
// 買い目を版重みで混ぜる5つ目の追加版。既存版の買い目は変更しない。
//   点のスコア = Σ 版重み / (1 + 0.3 × その版での順位0始まり)
//   単の重み: 理屈3・直感力2・現行1・厳選0.5
//   複の重み: 直感力2・現行1・理屈1・厳選0.5
//   候補は4版の買い目の和集合 (現行→厳選→理屈→直感力の順に
//   初出順)、スコア降順に単12点・複4組 (同点は初出順で安定)。
// 測定 (theory-set/keirin-4versions-synthesis-20261230、探索367形・
// 選択バイアスあり): 単545R (12-19〜29、直感力後付け517R含む)
// 42.6/107.6 (前41.5/89.8・後43.6/125.4・最大払戻除83.1)、
// 複266R (12-25〜29、後付け238R含む) 50.8/82.6 (前49.6/82.2・
// 後51.9/83.0・除78.8)。全4版単独すべてへの厳密ゲートは不通過で、
// 直感力分はほぼ後付け参考のため、ライブ実績で判定する。
// 2026-12-30の未発走レースから適用。過去分は retrospective 指定で
// 後付け参考として追加する (当時の公開予想ではない)。4版の買い目が
// そろわないレースは fallback 記録にし、並び補完後の後付け構築
// (late-build-lib) で追加する。同じ入力では同じ出力 (冪等)。
//
// 期の古さ追加 (2026-12-30 ユーザー指示「いれる今日のモーニング
// 1Rから最終形態の方を上書きして」): 単だけ、候補版「期の古さ」
// (PL exp(0.72*z(得点)+0.36*z(-期)) の単12点) を5版目として
// 重み1.0で追加する。複は不変。測定 (theory-set/
// keirin-new-definitions-20261230、9候補54形探索・選択バイアス
// あり): 単545R (直感力後付け517R含む) 42.6/107.6→43.3/111.3
// (前41.5/89.8→42.6/91.3、後43.6/125.4→44.0/131.2、最大除
// 83.1→86.8) で厳密ゲート通過。選手単位の信号は逆向き (来る
// のは期の若い側) で補正側の可能性があり、ライブ実績で判定する。
// 2026-12-30のモーニング1Rから、発走済み分も含め最終形態版を
// 上書きする (彼の明示指示)。旧形の単は shadowTanOrders に影
// 保存する。過去分の後付け参考 (retrospective) は旧形のまま。
const MIXED_FROM = '2026-12-30';
const MIXED_FORM = 'mixed-4versions-weighted-decay0.3';
const MIXED_VETERAN_FORM = 'mixed-4versions+veteranTanW1-weighted-decay0.3';
//
// 目安1・2位ゴール想定差替 (2026-12-31 ユーザー指示「すぐ入れて」):
// 単だけ、末尾2点を展開シミュレーション目安1・2位パターンの
// ゴール想定段階軸の上位順列 (現行12点に無いもの) 2点と差し替える。
// 複は不変。段階軸の定義は測定スクリプト theory-set/
// keirin-sim-stage-buy-20261231/measure.py の stage_buys(goal, top12)
// と完全一致: 目安1・2位パターンのゴール想定並びに目安%加重×位置
// 減衰0.6^位置で車スコアを作り、正規化してPL順列確率で全順列を
// 並べる (同率は順列の辞書式降順)。測定 (最終形態版保存分279R、
// 12/25〜30、大半後付け参考、探索32形・選択バイアスあり): 単
// 42.3/120.6 (最大除72.7、前53.2/182.0・後38.6/64.8 は差替後) →
// 差替後 45.9/123.2 (最大除75.3) で全体・前半・後半・最大除すべて
// 両方上。複はどの差替も回収が下がったため複には入れない。
// 2026-12-31の未発走レースから適用 (発走済み・過去日・後付け参考
// は旧形のまま)。旧形 (期の古さ追加形) の単12点は
// simGoalSwap.shadowTanOrders に影保存する。
const MIXED_SIMGOAL_FROM = '2026-12-31';
const MIXED_SIMGOAL_FORM =
  'mixed-4versions+veteranTanW1+simGoalTop12Swap2-weighted-decay0.3';
function mixedSimGoalRankedTan(riders, lineup) {
  let sim = null;
  try { sim = gensenScenarioSim({ riders, lineup }); } catch { sim = null; }
  if (!sim || !Array.isArray(sim.pct) || sim.pct.length !== 5) return null;
  const goals = [sim.goalA, sim.goalB, sim.goalC, sim.goalD, sim.goalE];
  // 目安1・2位 (同率はA→E順、測定の安定ソートと同一)
  const idx = [0, 1, 2, 3, 4]
    .sort((a, b) => sim.pct[b] - sim.pct[a]).slice(0, 2);
  const wsum = idx.reduce((s, i) => s + sim.pct[i], 0) || 1;
  const scores = new Map();
  for (const i of idx) {
    const seen = [];
    for (const n of goals[i] || []) if (!seen.includes(n)) seen.push(n);
    seen.forEach((n, pos) => {
      scores.set(n, (scores.get(n) || 0) +
        sim.pct[i] / wsum * (0.6 ** pos));
    });
  }
  for (const r of riders || [])
    if (r && Number.isInteger(r.num) && !scores.has(r.num))
      scores.set(r.num, 1e-9);
  const tot = [...scores.values()].reduce((s, v) => s + v, 0);
  if (!(tot > 0)) return null;
  const s = new Map([...scores].map(([n, v]) => [n, v / tot]));
  const nums = [...s.keys()];
  const perms = [];
  for (const a of nums) for (const b of nums) {
    if (b === a) continue;
    for (const c of nums) {
      if (c === a || c === b) continue;
      const p = s.get(a) * s.get(b) / (1 - s.get(a)) *
        s.get(c) / (1 - s.get(a) - s.get(b));
      perms.push({ t: [a, b, c], p });
    }
  }
  // 測定の tan.sort(reverse=True): 確率降順、同率は順列の辞書式降順
  perms.sort((x, y) => (y.p - x.p) ||
    (y.t[0] - x.t[0]) || (y.t[1] - x.t[1]) || (y.t[2] - x.t[2]));
  return {
    ranked: perms.map((o) => o.t.join('→')),
    patterns: idx.map((i) => 'ABCDE'[i]),
    pct: idx.map((i) => sim.pct[i]),
  };
}
function mixedVeteranTan(riders) {
  const rs = (Array.isArray(riders) ? riders : [])
    .filter((x) => x && Number.isInteger(x.num) &&
      typeof x.tokuten === 'number' && Number.isFinite(x.tokuten));
  if (rs.length < 3) return null;
  const z = (vals) => {
    const m = vals.reduce((s, v) => s + v, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((s, v) => s + (v - m) ** 2, 0) / vals.length);
    return vals.map((v) => (sd === 0 ? 0 : (v - m) / sd));
  };
  const tz = z(rs.map((x) => x.tokuten));
  const vz = z(rs.map((x) => -(typeof x.term === 'number' ? x.term : 0)));
  const w = new Map(rs.map((x, i) => [x.num, Math.exp(0.72 * tz[i] + 0.36 * vz[i])]));
  const total = [...w.values()].reduce((s, v) => s + v, 0);
  const nums = [...w.keys()].sort((a, b) => a - b);
  const perms = [];
  for (const a of nums) for (const b of nums) {
    if (b === a) continue;
    for (const c of nums) {
      if (c === a || c === b) continue;
      const q = (w.get(a) / total) *
        (w.get(b) / (total - w.get(a))) *
        (w.get(c) / (total - w.get(a) - w.get(b)));
      perms.push({ x: `${a}→${b}→${c}`, q, i: perms.length });
    }
  }
  return perms.sort((a, b) => (b.q - a.q) || (a.i - b.i))
    .slice(0, 12).map((o) => o.x);
}
function mixedNormTan(a) {
  if (!Array.isArray(a)) return null;
  const out = a.map((s) => String(s).replace(/-/g, '→'));
  return out.length === 12 && new Set(out).size === 12 ? out : null;
}
function mixedNormFuku(a) {
  if (!Array.isArray(a)) return null;
  const out = [];
  for (const s of a) {
    const k = s && typeof s === 'object' ? s.key : s;
    const ns = String(k).split('-').map(Number);
    if (ns.length !== 3 || ns.some((n) => !Number.isInteger(n))) return null;
    out.push([...ns].sort((x, y) => x - y).join('-'));
  }
  return out.length === 4 && new Set(out).size === 4 ? out : null;
}
export function buildMixed(p, riders = null, opts = {}) {
  if (!p) return null;
  const gp = p.gensenPicks || {};
  const gm = p.gensenMeyasu2 || {};
  const tk = p.tenkai || {};
  const tan = {
    main: mixedNormTan(gp.tanOrders && gp.tanOrders.hit),
    mey: gm.applied ? mixedNormTan(gm.tanOrders) : null,
    rik: mixedNormTan(p.gensenTanRikutsu),
    ten: tk.applied ? mixedNormTan(tk.tanOrders) : null,
  };
  const fuku = {
    main: mixedNormFuku(gp.fukuSets),
    mey: gm.applied ? mixedNormFuku(gm.fukuSets) : null,
    rik: mixedNormFuku(p.gensenFukuRikutsu),
    ten: tk.applied ? mixedNormFuku(tk.fukuSets) : null,
  };
  if (Object.values(tan).some((v) => !v) || Object.values(fuku).some((v) => !v))
    return null;
  const pick = (buys, weights, need) => {
    const keys = Object.keys(buys);
    const union = [];
    for (const v of keys)
      for (const x of buys[v]) if (!union.includes(x)) union.push(x);
    const score = (x) => keys.reduce((s, v) => {
      const i = buys[v].indexOf(x);
      return i < 0 ? s : s + weights[v] / (1 + 0.3 * i);
    }, 0);
    return union
      .map((x, i) => ({ x, i, s: score(x) }))
      .sort((a, b) => (b.s - a.s) || (a.i - b.i))
      .slice(0, need).map((o) => o.x);
  };
  const shadowTanOrders = pick(tan, { main: 1, mey: 0.5, rik: 3, ten: 2 }, 12);
  const veteranTanOrders = (opts && opts.veteran)
    ? mixedVeteranTan(riders) : null;
  const baseTanOrders = veteranTanOrders
    ? pick({ ...tan, vet: veteranTanOrders },
        { main: 1, mey: 0.5, rik: 3, ten: 2, vet: 1 }, 12)
    : shadowTanOrders;
  const fukuSets = pick(fuku, { main: 1, mey: 0.5, rik: 1, ten: 2 }, 4);
  if (baseTanOrders.length !== 12 || fukuSets.length !== 4) return null;
  // 目安1・2位ゴール想定差替 (2026-12-31〜、単の末尾2点だけ)
  let tanOrders = baseTanOrders;
  let simGoalSwap = null;
  if (opts && opts.simGoalSwap) {
    const stage = mixedSimGoalRankedTan(riders, opts.lineup);
    if (stage) {
      const added = stage.ranked
        .filter((x) => !baseTanOrders.includes(x)).slice(0, 2);
      if (added.length === 2) {
        tanOrders = [...baseTanOrders.slice(0, 10), ...added];
        simGoalSwap = {
          applied: true, form: 'sim-goal-top12-swap2',
          from: MIXED_SIMGOAL_FROM,
          patterns: stage.patterns, pct: stage.pct,
          added, dropped: baseTanOrders.slice(10),
          shadowForm: MIXED_VETERAN_FORM,
          shadowTanOrders: baseTanOrders,
        };
      }
    }
    if (!simGoalSwap)
      simGoalSwap = {
        applied: false, form: 'sim-goal-top12-swap2',
        from: MIXED_SIMGOAL_FROM, fallback: 'sim-unavailable',
      };
  }
  if (tanOrders.length !== 12 || new Set(tanOrders).size !== 12) return null;
  return { tanOrders, fukuSets, shadowTanOrders, veteranTanOrders, simGoalSwap };
}
export function applyMixed(race, dateStr = null, opts = {}) {
  const p = race && race.prediction;
  if (!p) return false;
  const retro = !!(opts && opts.retrospective);
  if (typeof dateStr !== 'string' || (!retro && dateStr < MIXED_FROM)) return false;
  // 期の古さ追加は2026-12-30モーニング1Rから (過去の後付け参考は旧形)
  const veteran = !retro && dateStr >= MIXED_FROM;
  // 目安1・2位ゴール想定差替は2026-12-31の未発走分から
  // (呼び出し側が未発走だけに絞る。過去の後付け参考は旧形)
  const simGoalSwap = !retro && dateStr >= MIXED_SIMGOAL_FROM;
  const built = buildMixed(p, race.riders,
    { veteran, simGoalSwap, lineup: race.lineup });
  if (!built) {
    p.mixed = {
      applied: false, form: veteran ? MIXED_VETERAN_FORM : MIXED_FORM,
      fallback: 'versions-unavailable', from: MIXED_FROM,
      ...(retro ? { retrospective: true } : {}),
    };
    return false;
  }
  p.mixed = {
    applied: true,
    form: built.simGoalSwap && built.simGoalSwap.applied
      ? MIXED_SIMGOAL_FORM
      : veteran ? MIXED_VETERAN_FORM : MIXED_FORM,
    tanWeights: veteran
      ? { rikutsu: 3, tenkai: 2, main: 1, gensen2: 0.5, veteran: 1 }
      : { rikutsu: 3, tenkai: 2, main: 1, gensen2: 0.5 },
    fukuWeights: { tenkai: 2, main: 1, rikutsu: 1, gensen2: 0.5 },
    tanOrders: built.tanOrders, fukuSets: built.fukuSets,
    ...(veteran ? {
      veteranTanOrders: built.veteranTanOrders,
      shadowForm: MIXED_FORM, shadowTanOrders: built.shadowTanOrders,
    } : {}),
    ...(built.simGoalSwap ? { simGoalSwap: built.simGoalSwap } : {}),
    from: MIXED_FROM,
    ...(retro ? { retrospective: true } : {}),
  };
  return true;
}
