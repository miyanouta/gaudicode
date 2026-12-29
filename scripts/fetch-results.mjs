// ============================================================
// GAUDICODE 競輪サイト 結果取得スクリプト
// ------------------------------------------------------------
// 指定日のレース結果 (着順・三連複/三連単の払戻) を楽天Kドリームスから
// 取得し、data/<date>.json の各レースに result としてマージする。
// あわせて予想プラン (鉄板/バランス/勝負) と三連単の的中判定も記録する。
// まだ結果が出ていないレースは result を付けずに残す (再実行で埋まる)。
//
// 使い方:
//   node scripts/fetch-results.mjs [YYYY-MM-DD] [--venue=<slug>]
// 前提: その日の data/<date>.json が存在すること (先に出走表を取得)。
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { parseSanrenpukuOdds, applyGensenTan, applyF6dBalance, applyMainAxisTan, applyFinalDaySwitch, applyMeyasu2BanteTan, applyLineDecision, applyLeaderBantePairFuku, applyYoungLineTan, applyTenkai, applyMixed } from './odds-lib.mjs';
import { extractFoulEvents, mergeFoulEventsFile } from './foul-events-lib.mjs';
import { parseScratchedFromRacecardHtml, parseScratchedFromResultHtml, mergeScratched } from './scratch-lib.mjs';
import { applyLateBuildMissingVersions } from './late-build-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const DELAY_MS = 500;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchHtml(url) {
  // リトライ付き (2026-11-19 強化): 一過性の失敗でレース全体を落とさない。
  // 4xx は再試行しても無駄なので即失敗、5xx・通信エラー・タイムアウトは再試行する。
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) });
      if (!res.ok) { const err = new Error(`HTTP ${res.status} ${url}`); err.httpStatus = res.status; throw err; }
      return await res.text();
    } catch (e) {
      lastErr = e;
      if (e.httpStatus && e.httpStatus < 500) break;
      if (attempt < 2) await sleep(1500 * (attempt + 1));
    }
  }
  throw lastErr;
}

function jstToday() {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' });
  return f.format(new Date());
}

// 結果一覧ページ -> 結果詳細リンク (pageType=showResult)
function findResultLinks(indexHtml, base) {
  const links = new Map();
  const re = /href="([^"]*racedetail[^"]*showResult[^"]*)"/gi;
  let m;
  while ((m = re.exec(indexHtml)) !== null) {
    let url;
    try { url = new URL(m[1], base).toString(); } catch { continue; }
    const seg = new URL(url).pathname.split('/').filter(Boolean);
    const venueSlug = seg[0] || 'unknown';
    const noMatch = url.match(/(\d{1,2})(?:[^\d]*)$/);
    links.set(url, { venueSlug, raceNo: noMatch ? Number(noMatch[1]) : null, url });
  }
  return [...links.values()];
}

// 結果詳細ページ -> { top3:[車番...], sanrenpuku:{combo,payout}, sanrentan:{combo,payout} }
function parseResult(html) {
  const dom = new JSDOM(html);
  const doc = dom.window.document;
  // 着順テーブル (ヘッダーに 着順 と 車番 を含む最初の表)
  let top3 = null;
  for (const tb of doc.querySelectorAll('table')) {
    const rows = [...tb.querySelectorAll('tr')];
    if (!rows.length) continue;
    const head = [...rows[0].children].map((c) => c.textContent.trim());
    const ri = head.indexOf('着順'); const ni = head.indexOf('車番');
    if (ri < 0 || ni < 0) continue;
    const placed = [];
    for (const tr of rows.slice(1)) {
      const cells = [...tr.children].map((c) => c.textContent.trim());
      const rank = Number(cells[ri]); const num = Number(cells[ni]);
      if (rank >= 1 && rank <= 3 && num >= 1 && num <= 9) placed.push({ rank, num });
    }
    if (placed.length >= 3) { top3 = placed.sort((a, b) => a.rank - b.rank).slice(0, 3).map((p) => p.num); }
    break;
  }
  if (!top3) return null;
  // 払戻: 三連複は dt が "2=3=5" 形式、三連単は "2-5-3" 形式
  const pay = (re) => {
    for (const dt of doc.querySelectorAll('dt')) {
      const t = dt.textContent.trim();
      if (!re.test(t)) continue;
      const dd = dt.nextElementSibling;
      const amt = dd ? Number((dd.textContent.match(/([\d,]+)円/) || [])[1]?.replace(/,/g, '')) : null;
      return { combo: t.replace(/=/g, '-'), payout: amt ?? null };
    }
    return null;
  };
  return {
    top3,
    sanrenpuku: pay(/^\d+=\d+=\d+$/),
    sanrentan: pay(/^\d+-\d+-\d+$/),
  };
}

const norm = (s) => s.split('-').map(Number).sort((a, b) => a - b).join('-');

// 開催最終日の判定 (2026-12-28 最終日切替): 翌日の出走表一覧に同場が
// 無ければ最終日と判定する (朝生成時点で判定可能)。翌日一覧が取れない
// 場合は isFinalDay=null で切り替えない。限界: 翌日に同場で別開催が
// 始まる場合は最終日でも切り替わらない。開催日目は保存済み前日データ
// の連続開催日から推定する (記録用、判定には使わない)。
async function finalDayInfoByVenue(dateStr, venueIds) {
  const out = new Map();
  if (dateStr < '2026-12-28') return out;
  const next = new Date(`${dateStr}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const p2 = (n) => String(n).padStart(2, '0');
  const nextStr = `${next.getUTCFullYear()}-${p2(next.getUTCMonth() + 1)}-${p2(next.getUTCDate())}`;
  let tomorrowSlugs = null;
  try {
    const [Y, M, D] = nextStr.split('-');
    const html = await fetchHtml(`https://keirin.kdreams.jp/racecard/${Y}/${M}/${D}/`);
    tomorrowSlugs = new Set();
    const re = /href="([^"]*racedetail[^"]*)"/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      try {
        const seg = new URL(m[1], `https://keirin.kdreams.jp/racecard/${Y}/${M}/${D}/`).pathname.split('/').filter(Boolean);
        if (seg[0]) tomorrowSlugs.add(seg[0]);
      } catch { /* 無視 */ }
    }
    if (!tomorrowSlugs.size) tomorrowSlugs = null;
  } catch { tomorrowSlugs = null; }
  for (const id of venueIds) {
    let meetingDay = 1;
    for (let back = 1; back <= 6; back++) {
      const d = new Date(`${dateStr}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - back);
      const ds = `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
      try {
        const prev = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', `${ds}.json`), 'utf8'));
        if ((prev.venues || []).some((v) => v.id === id)) meetingDay++;
        else break;
      } catch { break; }
    }
    out.set(id, {
      isFinalDay: tomorrowSlugs ? !tomorrowSlugs.has(id) : null,
      meetingDay,
      determination: tomorrowSlugs
        ? `next-day-racecard:${nextStr}:${tomorrowSlugs.has(id) ? 'venue-present' : 'venue-absent'}`
        : `next-day-racecard:${nextStr}:unavailable`,
    });
  }
  return out;
}


// 発走済みかどうか (startTime は JST の "H:MM" 表記)。発走後は三連単・勝負
// (厳選版) を凍結し、レース後のオッズで予想を作り直さない。オッズ自体は
// 結果確定時に確定オッズを1回だけ保存する (旧仕様の復元、下記 main 内)。
// startTime が取れていないレースは未発走扱い (従来どおり結果が出るまで更新)。
function raceStarted(r) {
  if (!r.startTime) return false;
  const m = String(r.startTime).match(/(\d{1,2}):(\d{2})/);
  if (!m) return false;
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }));
  return now.getHours() * 60 + now.getMinutes() >= Number(m[1]) * 60 + Number(m[2]);
}

// 代替取得先オッズパーク (2026-12-18 追加): 楽天Kドリームス緊急
// メンテナンスで結果リンクが取れないとき (2026-12-17夜 四日市・小倉
// ミッドナイト2〜9Rが未取込になった)、発走済みで結果未記録のレース
// だけオッズパークの結果ページから着順・三連複/三連単払戻を取る。
// 予想・買い目は変更しない。車番が出走表と合わない場合は採用しない。
function parseOddsparkResult(html, race) {
  const doc = new JSDOM(html).window.document;
  let top3 = null;
  for (const tb of doc.querySelectorAll('table')) {
    const rows = [...tb.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim()));
    const hi = rows.findIndex((cells) => cells.includes('着順') && cells.includes('車番'));
    if (hi < 0) continue;
    const ri = rows[hi].indexOf('着順'); const ni = rows[hi].indexOf('車番');
    const placed = [];
    for (const cells of rows.slice(hi + 1)) {
      const rank = Number(cells[ri]); const num = Number(cells[ni]);
      if (rank >= 1 && rank <= 3 && num >= 1 && num <= 9) placed.push({ rank, num });
    }
    if (placed.length >= 3) top3 = placed.sort((a, b) => a.rank - b.rank).slice(0, 3).map((p) => p.num);
    break;
  }
  if (!top3) return null;
  const riderNums = new Set((race.riders || []).map((x) => x.num));
  if (riderNums.size && !top3.every((n) => riderNums.has(n))) return null;
  const pay = (label) => {
    for (const tr of doc.querySelectorAll('tr')) {
      const cells = [...tr.children].map((c) => c.textContent.trim());
      if (cells[0] !== label) continue;
      const combo = (cells[1] || '').replace(/→/g, '-');
      const amt = Number(((cells[2] || '').match(/([\d,]+)円/) || [])[1]?.replace(/,/g, ''));
      if (/^\d+-\d+-\d+$/.test(combo)) return { combo, payout: Number.isFinite(amt) ? amt : null };
    }
    return null;
  };
  const sanrenpuku = pay('3連複'); const sanrentan = pay('3連単');
  if (!sanrenpuku || !sanrentan) return null;
  return { top3, sanrenpuku, sanrentan };
}

async function fetchOddsparkResult(venue, race, dateStr) {
  if (!venue.cd) return null;
  const ymd = dateStr.replace(/-/g, '');
  const url = `https://api.sp.oddspark.com/keirin/SpRaceResultInfo.do?kaisaiBi=${ymd}&joCode=${venue.cd}&joCd=${venue.cd}&raceNo=${race.no}`;
  const html = await fetchHtml(url);
  const parsed = parseOddsparkResult(html, race);
  return parsed ? { ...parsed, html } : null;
}

function evaluate(race, result) {
  const hits = {};
  const p = race.prediction;
  if (p?.plans && result.sanrenpuku) {
    const key = norm(result.sanrenpuku.combo);
    for (const tier of ['teppan', 'balance', 'shoubu']) {
      if (Array.isArray(p.plans[tier])) hits[tier] = p.plans[tier].map(norm).includes(key);
    }
  }
  if (p?.plansTan && result.sanrentan) {
    const ordered = result.sanrentan.combo.replace(/-/g, '→');
    for (const tier of ['teppan', 'balance', 'shoubu']) {
      if (Array.isArray(p.plansTan[tier])) hits['tan' + tier[0].toUpperCase() + tier.slice(1)] = p.plansTan[tier].includes(ordered);
    }
    hits.sanrentan = hits.tanTeppan;
  } else if (p?.sanrentan && result.sanrentan) {
    const ordered = result.sanrentan.combo.replace(/-/g, '→');
    hits.sanrentan = p.sanrentan.includes(ordered);
  }
  return hits;
}

// 並び (lineup) の補完 (表示専用、2026-12-26 追加): 朝生成時に並びが
// 取れなかったレース (2026-12-26 西武園・別府の全14Rで lineup=null。
// 前夜ミッドナイト2日目でコメント・並び未発表のまま生成された) を、
// 定期の結果更新のたびに取り直す。生成側 fetch-results.mjs には既に
// あったが表示側に無く、表示側の定期更新では補完されなかった。
// ここで埋めるのは lineup フィールドだけ。続く後付け構築
// (late-build-lib.mjs) が、並びがそろった未発走レースの欠けた
// 厳選（目安2位）版・理屈版だけを追加する (本線は変更しない)。
function parseLineGroups(html) {
  const i = html.indexOf('line_position');
  if (i < 0) return null;
  const seg = html.slice(i, i + 6000);
  const end = seg.indexOf('</dd>');
  const body = end > 0 ? seg.slice(0, end) : seg;
  const groups = body.split('icon_p space')
    .map((part) => [...part.matchAll(/<span class="p0\d\d">(\d)<\/span>/g)].map((m) => Number(m[1])))
    .filter((g) => g.length);
  return groups.length ? groups : null;
}

async function backfillLineup(data, dateStr, venueFilter) {
  const missing = [];
  for (const v of data.venues || []) {
    if (venueFilter && v.id !== venueFilter) continue;
    for (const r of v.races || []) {
      if (r.status === 'ready' && !(r.lineup || []).length) missing.push({ v, r });
    }
  }
  if (!missing.length) return 0;

  // 直感力版 (2026-12-29〜): 未発走レースだけ、B回数上位3車の3想定で
  // 組む追加版を構築する (冪等)。朝生成済みで記録が無い分と、並び
  // 補完で材料がそろった fallback 分が対象。既存版の買い目は変更
  // しない。発走済み・結果入り・過去日は触らない。
  if (dateStr >= '2026-12-29' && dateStr === jstToday()) {
    for (const v of data.venues) for (const r of v.races) {
      if (!r.prediction || r.result || raceStarted(r)) continue;
      const rec = r.prediction.tenkai;
      if (!rec || !rec.applied) applyTenkai(r, dateStr);
      // 最終形態版 (2026-12-30〜): 4版そろった未発走レースだけ構築
      const mx = r.prediction.mixed;
      if (dateStr >= '2026-12-30' && (!mx || !mx.applied)) applyMixed(r, dateStr);
    }
  }

  const [Y, M, D] = dateStr.split('-');
  const indexUrl = `https://keirin.kdreams.jp/racecard/${Y}/${M}/${D}/`;
  let links = [];
  try {
    const indexHtml = await fetchHtml(indexUrl);
    const map = new Map();
    const re = /href="([^"]*racedetail[^"]*)"/gi;
    let m;
    while ((m = re.exec(indexHtml)) !== null) {
      let url;
      try { url = new URL(m[1], indexUrl).toString(); } catch { continue; }
      const seg = new URL(url).pathname.split('/').filter(Boolean);
      const noMatch = url.match(/(\d{1,2})(?:[^\d]*)$/);
      map.set(url, { venueSlug: seg[0] || 'unknown', raceNo: noMatch ? Number(noMatch[1]) : null, url });
    }
    links = [...map.values()];
  } catch (e) {
    console.log(`[lineup] 出走表一覧の取得に失敗 (補完は次回): ${e.message || e}`);
    return 0;
  }
  if (!links.length) {
    console.log(`[lineup] 並び未取得 ${missing.length}レースあるが、出走表リンクが取れない (メンテナンス等)。次回更新で再試行`);
    return 0;
  }
  const byKey = new Map(links.map((l) => [`${l.venueSlug}:${l.raceNo}`, l]));
  let filled = 0;
  for (const { v, r } of missing) {
    const link = byKey.get(`${v.id}:${r.no}`);
    if (!link) continue;
    try {
      const html = await fetchHtml(link.url.split('?')[0]);
      const g = parseLineGroups(html);
      const nums = new Set((r.riders || []).map((x) => x.num));
      if (g && g.flat().every((n) => nums.has(n))) { r.lineup = g; filled++; }
    } catch { /* 次回更新で再試行 */ }
    await sleep(DELAY_MS);
  }
  console.log(`[lineup] 並び補完: ${filled}/${missing.length}レース`);
  return filled;
}

// 出走取消の把握 (2026-12-22 ユーザー指示「出走取消も把握して」):
// 結果未確定で発走が近いレース (発走4時間前〜発走1時間後、時刻不明は含む)
// の出走表を取り直し、欠車選手を race.scratched に記録する。
// 発表済み予想・買い目は作り直さない (把握と表示が目的)。
// 結果確定後の取消は着順表の「欠」で拾う (main 内)。
async function checkScratched(data, dateStr, venueFilter) {
  if (dateStr !== jstToday()) return 0;
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }));
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const targets = [];
  for (const v of data.venues || []) {
    if (venueFilter && v.id !== venueFilter) continue;
    for (const r of v.races || []) {
      if (r.status !== 'ready' || r.result) continue;
      const m = String(r.startTime || '').match(/(\d{1,2}):(\d{2})/);
      if (m) {
        const diff = Number(m[1]) * 60 + Number(m[2]) - nowMin;
        if (diff > 240 || diff < -60) continue;
      }
      targets.push({ v, r });
    }
  }
  if (!targets.length) return 0;
  const [Y, M, D] = dateStr.split('-');
  const indexUrl = `https://keirin.kdreams.jp/racecard/${Y}/${M}/${D}/`;
  let byKey;
  try {
    const indexHtml = await fetchHtml(indexUrl);
    byKey = new Map();
    const re = /href="([^"]*racedetail[^"]*)"/gi;
    let m;
    while ((m = re.exec(indexHtml)) !== null) {
      let url;
      try { url = new URL(m[1], indexUrl).toString(); } catch { continue; }
      const seg = new URL(url).pathname.split('/').filter(Boolean);
      const noMatch = url.match(/(\d{1,2})(?:[^\d]*)$/);
      byKey.set(`${seg[0] || 'unknown'}:${noMatch ? Number(noMatch[1]) : null}`, url.split('?')[0]);
    }
  } catch (e) {
    console.log(`[取消] 出走表一覧の取得に失敗 (次回更新で再試行): ${e.message || e}`);
    return 0;
  }
  let found = 0;
  for (const { v, r } of targets) {
    const url = byKey.get(`${v.id}:${r.no}`);
    if (!url) continue;
    try {
      const html = await fetchHtml(url);
      const added = mergeScratched(r, parseScratchedFromRacecardHtml(html), 'racecard');
      if (added) {
        found += added;
        console.log(`[取消] ${v.id} ${r.no}R 出走取消を検出: ${r.scratched.map((s) => s.num + '番' + (s.name || '')).join('・')}`);
      }
    } catch { /* 次回更新で再試行 */ }
    await sleep(DELAY_MS);
  }
  console.log(`[取消] 発走前チェック: 対象${targets.length}レース / 新規検出${found}人`);
  return found;
}

async function main() {
  const args = process.argv.slice(2);
  const dateStr = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)) || jstToday();
  const venueFilter = (args.find((a) => a.startsWith('--venue=')) || '').split('=')[1] || null;
  const dataPath = path.join(ROOT, 'data', `${dateStr}.json`);
  if (!fs.existsSync(dataPath)) throw new Error(`data/${dateStr}.json がありません。先に出走表を取得してください。`);
  const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));

  // 並びの補完 (表示専用・予想は変更しない)
  try { await backfillLineup(data, dateStr, venueFilter); } catch { /* 並び補完失敗で結果取得は止めない */ }

  // 並び取得後の後付け構築 (2026-12-28 ユーザー指示「拾えますよね？」):
  // 朝生成時に並び未公開で厳選（目安2位）版・理屈版が
  // sim-unavailable だった未発走レースは、並び補完後に欠けた版だけを
  // 構築して追加する (本線の公開済み買い目は変更しない。記録は
  // prediction.lateBuild、表示ラベル「並び取得後に構築」)。
  // 発走済み・結果入り・過去日は触らない。
  if (dateStr >= '2026-12-28' && dateStr === jstToday()) {
    for (const v of data.venues) for (const r of v.races) {
      if (venueFilter && v.id !== venueFilter) continue;
      if (!r.prediction || r.result || raceStarted(r)) continue;
      try {
        const built = applyLateBuildMissingVersions(r, dateStr);
        if (built.length) console.log(`[並び取得後に構築] ${v.id} ${r.no}R: ${built.join(', ')}`);
      } catch (e) {
        console.log(`[並び取得後に構築] ${v.id} ${r.no}R 失敗 (次回更新で再試行): ${e.message || e}`);
      }
    }
  }

  // 出走取消の把握 (発走前チェック、表示専用・予想は変更しない)
  try { await checkScratched(data, dateStr, venueFilter); } catch { /* 取消チェック失敗で結果取得は止めない */ }

  // 本線単 軸1・2着位置差替 (保留中・odds-libの日付ゲート無効のため適用されない): 朝生成済みの未発走
  // レースへ初回適用し、材料がそろった fallback 分や土台が作り直さ
  // れた分も再適用する (冪等)。発走済み・結果入り・過去日は触らない。
  if (dateStr >= '2026-12-30' && dateStr === jstToday()) {
    for (const v of data.venues) for (const r of v.races) {
      if (!r.prediction || r.result || raceStarted(r)) continue;
      const rec = r.prediction.mainAxisTan;
      const cur = r.prediction.gensenPicks && r.prediction.gensenPicks.tanOrders
        ? r.prediction.gensenPicks.tanOrders.hit : null;
      const ldMain = r.prediction.lineDecision && r.prediction.lineDecision.mainTan &&
        r.prediction.lineDecision.mainTan.applied &&
        JSON.stringify(cur) === JSON.stringify(r.prediction.lineDecision.mainTan.tanOrders);
      const ylMain = r.prediction.youngLineTan && r.prediction.youngLineTan.mainTan &&
        r.prediction.youngLineTan.mainTan.applied &&
        JSON.stringify(cur) === JSON.stringify(r.prediction.youngLineTan.mainTan.tanOrders);
      const ok = ldMain || ylMain || (rec && rec.applied &&
        JSON.stringify(cur) === JSON.stringify(rec.tanOrders));
      if (!ok) applyMainAxisTan(r, dateStr);
    }
  }

  // 開催最終日切替 (2026-12-28〜): 未発走レースだけ、最終日は厳選
  // （目安2位）版単を理屈版単に切り替える (冪等)。発走済み・結果入り・
  // 過去日は触らない。判定は翌日出走表一覧 (同場が無ければ最終日)。
  if (dateStr >= '2026-12-28' && dateStr === jstToday()) {
    try {
      const finalDayInfo = await finalDayInfoByVenue(dateStr, data.venues.map((v) => v.id));
      for (const v of data.venues) for (const r of v.races) {
        if (!r.prediction || r.result || raceStarted(r)) continue;
        const rec = r.prediction.finalDaySwitch;
        const gm = r.prediction.gensenMeyasu2;
        const banteRec = r.prediction.meyasu2BanteTan;
        const banteOnTop = banteRec && banteRec.applied && gm &&
          JSON.stringify(gm.tanOrders) === JSON.stringify(banteRec.tanOrders);
        const ldMey = r.prediction.lineDecision && r.prediction.lineDecision.meyasu2Tan &&
          r.prediction.lineDecision.meyasu2Tan.applied && gm &&
          JSON.stringify(gm.tanOrders) ===
            JSON.stringify(r.prediction.lineDecision.meyasu2Tan.tanOrders);
        const ylMey = r.prediction.youngLineTan && r.prediction.youngLineTan.meyasu2Tan &&
          r.prediction.youngLineTan.meyasu2Tan.applied && gm &&
          JSON.stringify(gm.tanOrders) ===
            JSON.stringify(r.prediction.youngLineTan.meyasu2Tan.tanOrders);
        const ok = banteOnTop || ldMey || ylMey || (rec && ((rec.applied && gm &&
          JSON.stringify(gm.tanOrders) === JSON.stringify(rec.tanOrders)) ||
          (!rec.applied && rec.fallback === 'not-final-day')));
        if (!ok) applyFinalDaySwitch(r, dateStr, finalDayInfo.get(v.id));
      }
    } catch (e) { console.log(`[最終日切替] 失敗 (結果取得は止めない): ${e.message || e}`); }
  }

  // 厳選（目安2位）版単 番手1着差替2 (2026-12-29〜): 未発走レースだけ、
  // 最終日切替適用後の厳選版単の弱い2点を番手1着順列と差し替える
  // (冪等)。発走済み・結果入り・過去日は触らない。
  if (dateStr >= '2026-12-29' && dateStr === jstToday()) {
    for (const v of data.venues) for (const r of v.races) {
      if (!r.prediction || r.result || raceStarted(r)) continue;
      const rec = r.prediction.meyasu2BanteTan;
      const gm = r.prediction.gensenMeyasu2;
      const ldMey = r.prediction.lineDecision && r.prediction.lineDecision.meyasu2Tan &&
        r.prediction.lineDecision.meyasu2Tan.applied && gm &&
        JSON.stringify(gm.tanOrders) ===
          JSON.stringify(r.prediction.lineDecision.meyasu2Tan.tanOrders);
      const ylMey = r.prediction.youngLineTan && r.prediction.youngLineTan.meyasu2Tan &&
        r.prediction.youngLineTan.meyasu2Tan.applied && gm &&
        JSON.stringify(gm.tanOrders) ===
          JSON.stringify(r.prediction.youngLineTan.meyasu2Tan.tanOrders);
      const ok = ldMey || ylMey || (rec && rec.applied && gm &&
        JSON.stringify(gm.tanOrders) === JSON.stringify(rec.tanOrders));
      if (!ok) applyMeyasu2BanteTan(r, dateStr);
    }
  }

  // 先頭→番手差替4形 (2026-12-29〜): 未発走レースだけ、本線単・
  // 厳選（目安2位）版単・理屈版単の弱い2点を先頭→番手順列と、
  // 本線複の弱い1組を3人同線組と差し替える (冪等)。厳選版単は
  // 番手形を置き換えるため番手差替の後に呼ぶ。並び補完・後付け
  // 構築で材料がそろった fallback 分も再適用する。発走済み・
  // 結果入り・過去日は触らない。
  if (dateStr >= '2026-12-29' && dateStr === jstToday()) {
    for (const v of data.venues) for (const r of v.races) {
      if (!r.prediction || r.result || raceStarted(r)) continue;
      const rec = r.prediction.lineDecision;
      const p = r.prediction;
      const curFuku = (p.gensenPicks && Array.isArray(p.gensenPicks.fukuSets))
        ? p.gensenPicks.fukuSets.map((x) => x && x.key) : null;
      // 先頭+番手組差替・若ライン差替が上に重なっている場合は
      // 現在値がその形になるため、影がライン形と一致していれば
      // ライン差替は適用済みとして再適用しない (再適用すると
      // 若ライン形・先頭番手組形を土台にして順序と影が壊れる)。
      const yl = p.youngLineTan;
      const pair = p.leaderBantePairFuku;
      const curMain = p.gensenPicks && p.gensenPicks.tanOrders
        ? p.gensenPicks.tanOrders.hit : null;
      const curMey = p.gensenMeyasu2 ? p.gensenMeyasu2.tanOrders : null;
      const mainOk = rec && rec.mainTan && rec.mainTan.applied &&
        (JSON.stringify(curMain) === JSON.stringify(rec.mainTan.tanOrders) ||
          (yl && yl.mainTan && yl.mainTan.applied &&
            JSON.stringify(curMain) === JSON.stringify(yl.mainTan.tanOrders) &&
            JSON.stringify(yl.mainTan.shadowTanOrders) ===
              JSON.stringify(rec.mainTan.tanOrders)));
      const meyOk = rec && rec.meyasu2Tan && rec.meyasu2Tan.applied &&
        (JSON.stringify(curMey) === JSON.stringify(rec.meyasu2Tan.tanOrders) ||
          (yl && yl.meyasu2Tan && yl.meyasu2Tan.applied &&
            JSON.stringify(curMey) === JSON.stringify(yl.meyasu2Tan.tanOrders) &&
            JSON.stringify(yl.meyasu2Tan.shadowTanOrders) ===
              JSON.stringify(rec.meyasu2Tan.tanOrders)));
      const fukuOk = rec && rec.mainFuku && rec.mainFuku.applied &&
        (JSON.stringify(curFuku) === JSON.stringify(rec.mainFuku.fukuSets) ||
          (pair && pair.applied &&
            JSON.stringify(curFuku) === JSON.stringify(pair.fukuSets) &&
            JSON.stringify(pair.shadowFukuSets) ===
              JSON.stringify(rec.mainFuku.fukuSets)));
      const ok = mainOk && meyOk && fukuOk &&
        rec.rikutsuTan && rec.rikutsuTan.applied &&
        JSON.stringify(p.gensenTanRikutsu) ===
          JSON.stringify(rec.rikutsuTan.tanOrders);
      if (!ok) applyLineDecision(r, dateStr);
    }
  }

  // 本線複 先頭+番手組差替1 (2026-12-29〜): 未発走レースだけ、
  // ライン形の本線複の弱い1組を先頭+番手を含む組と差し替える
  // (冪等)。ライン差替の後に呼ぶ。並び補完・後付け構築で材料が
  // そろった fallback 分も再適用する。発走済み・結果入り・
  // 過去日は触らない。
  if (dateStr >= '2026-12-29' && dateStr === jstToday()) {
    for (const v of data.venues) for (const r of v.races) {
      if (!r.prediction || r.result || raceStarted(r)) continue;
      const rec = r.prediction.leaderBantePairFuku;
      const p = r.prediction;
      const curFuku = (p.gensenPicks && Array.isArray(p.gensenPicks.fukuSets))
        ? p.gensenPicks.fukuSets.map((x) => x && x.key) : null;
      const ok = rec && rec.applied &&
        JSON.stringify(curFuku) === JSON.stringify(rec.fukuSets);
      if (!ok) applyLeaderBantePairFuku(r, dateStr);
    }
  }

  // 拮抗時若いライン先頭→番手差替1 (2026-12-29〜): 未発走
  // レースだけ、拮抗時 (本線単は先頭得点差<5、厳選（目安2位）
  // 版単は<3、両先頭の年齢差5歳以上) に弱い1点を若いラインの
  // 先頭→番手順列と差し替える (冪等)。条件不成立
  // (condition-not-met) は再試行対象にしない。ライン差替の後に
  // 呼ぶ。並び補完・後付け構築で材料がそろった fallback 分も
  // 再適用する。発走済み・結果入り・過去日は触らない。
  if (dateStr >= '2026-12-29' && dateStr === jstToday()) {
    for (const v of data.venues) for (const r of v.races) {
      if (!r.prediction || r.result || raceStarted(r)) continue;
      const rec = r.prediction.youngLineTan;
      const p = r.prediction;
      const partOk = (part, cur) => part && ((part.applied &&
        JSON.stringify(cur) === JSON.stringify(part.tanOrders)) ||
        (!part.applied && part.fallback === 'condition-not-met'));
      const ok = rec &&
        partOk(rec.mainTan, p.gensenPicks && p.gensenPicks.tanOrders
          ? p.gensenPicks.tanOrders.hit : null) &&
        partOk(rec.meyasu2Tan, p.gensenMeyasu2 ? p.gensenMeyasu2.tanOrders : null);
      if (!ok) applyYoungLineTan(r, dateStr);
    }
  }

  // 最終形態版 (2026-12-30〜): 既存4版の買い目がそろった未発走
  // レースで、4版の最終形から版重み混合を構築する (冪等)。
  // 並び補完・後付け構築・各差し替えの後に呼ぶことで、土台の
  // 4版が作り直された分も最終形に一致させる。発走済み・結果
  // 入り・過去日は触らない。
  if (dateStr >= '2026-12-30' && dateStr === jstToday()) {
    for (const v of data.venues) for (const r of v.races) {
      if (!r.prediction || r.result || raceStarted(r)) continue;
      applyMixed(r, dateStr);
    }
  }

  const [Y, M, D] = dateStr.split('-');
  const indexUrl = `https://keirin.kdreams.jp/raceresult/${Y}/${M}/${D}/`;
  console.log(`[results] ${indexUrl}`);
  const indexHtml = await fetchHtml(indexUrl);
  let links = findResultLinks(indexHtml, indexUrl);
  if (venueFilter) links = links.filter((l) => l.venueSlug === venueFilter);
  console.log(`[results] 結果リンク: ${links.length}件`);
  const byKey = new Map(links.map((l) => [`${l.venueSlug}:${l.raceNo}`, l]));

  let updated = 0, pending = 0, failed = 0;
  // 失格・落車イベントの蓄積 (表示専用)。結果取得のついでに全着順表から
  // 抜き出し、期は当日出走表で照合する。失敗しても結果取得は止めない。
  const foulEvents = [];
  const foulUnresolved = [];
  let foulScanned = 0;
  for (const v of data.venues) {
    for (const r of v.races) {
      const link = byKey.get(`${v.id}:${r.no}`);
      if (!link) {
        // Kドリームスで結果リンクが取れない場合はオッズパークで代替取得
        if (!r.result && (dateStr < jstToday() || raceStarted(r))) {
          try {
            const alt = await fetchOddsparkResult(v, r, dateStr);
            if (alt) {
              try { mergeScratched(r, parseScratchedFromResultHtml(alt.html || ''), 'result'); } catch { /* 取消記録の失敗は無視 */ }
              const { html: _altHtml, ...altResult } = alt;
              r.result = { ...altResult, hits: evaluate(r, altResult) };
              updated++;
              console.log(`[results] ${v.id} ${r.no}R オッズパーク代替取得: ${alt.sanrentan.combo}`);
            } else pending++;
          } catch (e) {
            pending++;
            console.log(`[results] ${v.id} ${r.no}R 代替取得失敗: ${e.message || e}`);
          }
          await sleep(DELAY_MS);
        } else pending++;
        continue;
      }
      const hadResult = !!r.result;
      try {
        const html = await fetchHtml(link.url);
        const result = parseResult(html);
        if (!result) { pending++; }
        else {
          r.result = { ...result, hits: evaluate(r, result) };
          try { mergeScratched(r, parseScratchedFromResultHtml(html), 'result'); } catch { /* 取消記録の失敗は無視 */ }
          updated++;
        }
        try {
          const fe = extractFoulEvents(html, dateStr, v, r);
          if (fe.scanned) foulScanned++;
          foulEvents.push(...fe.events);
          foulUnresolved.push(...fe.unresolved);
        } catch { /* 失格蓄積の失敗は無視 (結果の記録自体は済んでいる) */ }
      } catch (e) {
        failed++;
        console.log(`[results] ${v.id} ${r.no}R 取得失敗: ${e.message || e}`);
      }
      // 結果が今回確定したレースは、確定オッズを保存する (旧仕様の復元)。
      // 旧仕様では発走後も「結果が未記録な間はオッズ更新が走る」ため、終了した
      // レースの保存オッズは最終的に確定オッズになっていた。厳選版の導入で
      // 発走時点の凍結を入れた際、オッズまで止まってしまったので、結果確定の
      // タイミングで1回だけ確定オッズを取り直す。三連単・勝負は発走時点で
      // 凍結されたままにし、ここでは再構築しない (applyGensenTan は呼ばない)。
      if (!hadResult && r.result) {
        try {
          const base = link.url.split('?')[0];
          const oh = await fetchHtml(base + '?pageType=odds&kakeshikiType=3renhuku');
          const odds = parseSanrenpukuOdds(oh);
          if (odds) { r.odds = odds; r.oddsAt = new Date().toISOString(); }
        } catch { /* 確定オッズの保存失敗は無視 (結果の記録自体は済んでいる) */ }
      }
      // 朝固定 (2026-11-16 採用): 厳選は朝の生成で確定させ、以後は作り直さ
      // ない。ここで作るのは、朝に厳選が付かなかったレース (オッズ取得失敗
      // など) への初回適用だけ。一度付いた厳選と保存オッズは二度と変えない。
      // 過去日の再実行でも、結果を取りこぼしたレースをレース後オッズで
      // 作り直さないよう、日付が過ぎたデータは凍結する。
      const frozen = dateStr < jstToday() || raceStarted(r);
      if (!r.result && r.prediction && !frozen && r.prediction.tanBasis !== 'gensen') {
        try {
          const base = link.url.split('?')[0];
          const oh = await fetchHtml(base + '?pageType=odds&kakeshikiType=3renhuku');
          const odds = parseSanrenpukuOdds(oh);
          if (odds) {
            r.odds = odds; r.oddsAt = new Date().toISOString();
            applyGensenTan(r, dateStr);
            // F6d 案B: 厳選の初回適用と同じタイミングで、導出の後に
            // バランス入替も初回適用する (朝に適用済みなら二重適用しない)
            applyF6dBalance(r, dateStr);
          }
        } catch { /* オッズ更新失敗は無視 */ }
      }
      await sleep(DELAY_MS);
    }
  }
  data.resultsUpdatedAt = new Date().toISOString();
  fs.writeFileSync(dataPath, JSON.stringify(data, null, 2), 'utf8');
  console.log(`[done] 結果を記録: ${updated}レース / 未確定: ${pending} / 失敗: ${failed}`);
  try {
    const m = mergeFoulEventsFile(path.join(ROOT, 'data'), dateStr, foulEvents, foulUnresolved, foulScanned);
    console.log(`[foul] 失格・落車イベント蓄積: 追加${m.added}件 / 累計${m.total}件 / 照合不可${m.unresolved}件 (走査${foulScanned}レース)`);
  } catch (e) {
    console.log(`[foul] 蓄積に失敗 (結果取得には影響なし): ${e.message || e}`);
  }
}

main().catch((e) => { console.error('[fatal]', e); process.exit(1); });
