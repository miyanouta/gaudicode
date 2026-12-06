// ============================================================
// 失格・落車イベントの日次蓄積 (表示専用データの鮮度維持)
// ------------------------------------------------------------
// fetch-results.mjs が結果詳細ページを取得するついでに、全着順表から
// 失 (失格)・落 (落車) のイベントを抜き出し、data/foul-events.json に
// 蓄積する。期 (term) は保存済みの当日出走表 (data/<date>.json の
// riders: 車番・氏名・期) でローカル照合する (追加取得なし)。
// 車番が一致し氏名も一致した選手だけを採用し、照合できないものは
// unresolved に記録して使わない (同姓同名の誤爆防止)。
// 予想 (印・買い目・推奨・厳選) の計算には一切使わない。
// ここでの失敗は結果取得を止めない (呼び出し側で try/catch 分離)。
// 蓄積ファイルは直近6ヶ月分だけ保持する (foul-riders.json の
// 再生成は build-foul-riders.mjs が朝生成前に行う)。
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';

const normSpace = (s) => String(s || '').replace(/[\s　]+/g, ' ').trim();
const squash = (s) => String(s || '').replace(/[\s　]+/g, '');

// 結果詳細ページ -> 全選手分の着順表 [{num, name, rank, reason}]
// (rank は '1'..'9' のほか '失' '落' '欠' '故' など)
export function parseFullResultTable(html) {
  const dom = new JSDOM(html);
  const doc = dom.window.document;
  for (const tb of doc.querySelectorAll('table')) {
    const rows = [...tb.querySelectorAll('tr')];
    if (!rows.length) continue;
    const head = [...rows[0].children].map((c) => normSpace(c.textContent));
    const ri = head.indexOf('着順');
    const ni = head.indexOf('車番');
    const pi = head.indexOf('選手名');
    if (ri < 0 || ni < 0 || pi < 0) continue;
    const ci = head.indexOf('勝敗因');
    const riders = [];
    for (const tr of rows.slice(1)) {
      const cells = [...tr.children].map((c) => normSpace(c.textContent));
      const num = Number(cells[ni]);
      const name = cells[pi] || '';
      if (!(num >= 1 && num <= 9) || !name) continue;
      riders.push({ num, name, rank: cells[ri] || '', reason: ci >= 0 ? (cells[ci] || '') : '' });
    }
    if (riders.length >= 5) return riders;
  }
  return null;
}

// 1レース分のHTMLから失格・落車イベントを抽出し、当日出走表で期を照合する。
// venue: {id, name} / race: 当日データのレース (riders に num/name/term)
// 戻り値: { events: [...], unresolved: [...], scanned: bool }
export function extractFoulEvents(html, dateStr, venue, race) {
  const table = parseFullResultTable(html);
  if (!table) return { events: [], unresolved: [], scanned: false };
  const roster = new Map((race.riders || []).map((r) => [Number(r.num), r]));
  const events = [];
  const unresolved = [];
  for (const row of table) {
    if (row.rank !== '失' && row.rank !== '落') continue;
    const base = {
      date: dateStr,
      venueSlug: venue.id,
      venue: venue.name || venue.id,
      raceNo: race.no,
      num: row.num,
      rank: row.rank,
      reason: row.rank === '失' ? (row.reason || '') : '',
    };
    const r = roster.get(row.num);
    if (!r || r.term == null) {
      unresolved.push({ ...base, name: row.name, why: '出走表に該当車番・期なし' });
      continue;
    }
    if (squash(r.name) !== squash(row.name)) {
      unresolved.push({ ...base, name: row.name, why: `氏名不一致 (出走表: ${r.name})` });
      continue;
    }
    events.push({ ...base, name: r.name, term: r.term });
  }
  return { events, unresolved, scanned: true };
}

function monthsBefore(dateStr, months) {
  const [y, m, d] = dateStr.split('-').map(Number);
  let ty = y, tm = m - months;
  while (tm <= 0) { tm += 12; ty -= 1; }
  const lastDay = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  const td = Math.min(d, lastDay);
  const p = (n) => String(n).padStart(2, '0');
  return `${ty}-${p(tm)}-${p(td)}`;
}

const eventKey = (e) => `${e.date}|${e.venueSlug}|${e.raceNo}|${e.num}|${e.rank}`;

// data/foul-events.json へマージ保存する (冪等・原子的書換)。
// scannedRaces: この日付で全着順表まで読めたレース数 (カバー範囲の記録用)
export function mergeFoulEventsFile(dataDir, dateStr, newEvents, newUnresolved, scannedRaces) {
  const file = path.join(dataDir, 'foul-events.json');
  let store = { events: [], unresolved: [], scanned: {} };
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (j && Array.isArray(j.events)) store = { events: j.events, unresolved: j.unresolved || [], scanned: j.scanned || {} };
  } catch { /* 無ければ新規 */ }
  const byKey = new Map(store.events.map((e) => [eventKey(e), e]));
  let added = 0;
  for (const e of newEvents) {
    if (!byKey.has(eventKey(e))) { byKey.set(eventKey(e), e); added++; }
  }
  const unByKey = new Map(store.unresolved.map((e) => [eventKey(e), e]));
  for (const e of newUnresolved) {
    if (!unByKey.has(eventKey(e))) unByKey.set(eventKey(e), e);
  }
  // 直近6ヶ月分だけ保持 (表示窓4ヶ月 + 余裕)
  const floor = monthsBefore(dateStr, 6);
  const events = [...byKey.values()].filter((e) => e.date >= floor)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const unresolved = [...unByKey.values()].filter((e) => e.date >= floor)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const prev = store.scanned[dateStr];
  store.scanned[dateStr] = {
    races: Math.max(prev?.races || 0, scannedRaces || 0),
    at: new Date().toISOString(),
  };
  for (const d of Object.keys(store.scanned)) if (d < floor) delete store.scanned[d];
  const out = {
    updatedAt: new Date().toISOString(),
    note: '失格(失)・落車(落)イベントの日次蓄積。期は当日出走表で照合済み。表示専用 (予想には不使用)。直近6ヶ月分を保持。',
    events,
    unresolved,
    scanned: store.scanned,
  };
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2), 'utf8');
  fs.renameSync(tmp, file);
  return { added, total: events.length, unresolved: unresolved.length };
}
