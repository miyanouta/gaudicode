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
export function buildGensen(plans, oddsMap, axis = null, riders = null, anaNum = null) {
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
  const dOrders = buildGensenDOrders(pool, riders, anaNum);
  if (dOrders) {
    return {
      orders: dOrders,
      picks: {
        set1: tepSorted.length ? tepSorted[0] : null,
        set2: balAddSorted.length ? balAddSorted[0] : null,
        set3: null, selectedPortion: 'teppan', method: 'D',
        sets: pool.map((s) => ({ key: s.key, portion: s.portion })),
      },
    };
  }
  // フォールバック: 従来ルール (鉄板#1＋バランス追加#1)
  const set1 = tepSorted.length ? tepSorted[0] : null;
  const set2 = balAddSorted.length ? balAddSorted[0] : null;
  if (!set1 || !set2 || set1 === set2) return null;
  const out = [];
  for (const s of [set1, set2]) for (const t of expandGensenSet(s)) if (!out.includes(t)) out.push(t);
  if (!out.length) return null;
  return { orders: out, picks: { set1, set2, set3: null, selectedPortion: 'teppan' } };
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
export function applyGensenTan(race) {
  const p = race && race.prediction;
  if (!p || !p.plans || !p.plansTan) return false;
  const g = buildGensen(p.plans, race.odds, axisPairOf(race), race.riders, p.ana ? p.ana.num : null);
  if (!g) return false;
  p.plansTan.shoubu = g.orders;
  p.tanBasis = 'gensen';
  p.gensenPicks = g.picks;
  return true;
}
