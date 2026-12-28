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
function gensenScenarioSim(race){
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
export function applyGensenTan(race, dateStr = null) {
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
