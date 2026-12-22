// ============================================================
// 出走取消 (欠車) の把握 (2026-12-22 ユーザー指示「出走取消も把握して」)
// ------------------------------------------------------------
// 取消選手を race.scratched = [{num, name, source, detectedAt}] に記録する。
// source: 'morning' (朝生成時点で取消済み・予想には含まれていない) /
//         'racecard' (日中の出走表で検出・発表済み予想はそのまま) /
//         'result' (結果の着順表で「欠」として確定)。
// 予想・買い目は一切作り直さない (発表済み予想は変えない原則)。
// 表示側はこのフィールドで欠車バッジ・取消バナー・買い目中の取消車番を出す。
// generator / display 両リポジトリに同内容を置く (日中の結果更新は
// display 側スクリプトで走るため)。
// ============================================================
import { JSDOM } from 'jsdom';

const normSpace = (s) => String(s || '').replace(/[\s　]+/g, ' ').trim();

// 名前セル「姓 名 府 県/36/110（欠車）」等から選手名だけを取り出す。
const PREFS = ['北海道','青森','岩手','宮城','秋田','山形','福島','茨城','栃木','群馬','埼玉','千葉','東京','神奈川','新潟','富山','石川','福井','山梨','長野','岐阜','静岡','愛知','三重','滋賀','京都','大阪','兵庫','奈良','和歌山','鳥取','島根','岡山','広島','山口','徳島','香川','愛媛','高知','福岡','佐賀','長崎','熊本','大分','宮崎','鹿児島','沖縄'];
const PREF_FORMS = PREFS.flatMap((p) => p.length === 2 ? [[...p].join(' '), p] : [p]);
export function nameFromNameCell(cell) {
  const clean = String(cell || '').replace(/（.*?）/g, '').replace(/\(.*?\)/g, '').trim();
  const m = clean.match(/^(.+)\/(\d{2})\/(\d{2,3})$/);
  if (!m) return clean.replace(/欠車/g, '').trim();
  for (const form of PREF_FORMS) {
    if (m[1].endsWith(' ' + form)) return m[1].slice(0, -(form.length + 1)).trim();
  }
  return m[1].trim();
}

// 出走表ページ (レース詳細) -> 欠車選手 [{num, name}]
// 名前セルに （欠車） が付く行を拾う。車番は名前セルの1つ前。
export function parseScratchedFromRacecardHtml(html) {
  const doc = new JSDOM(html).window.document;
  const out = new Map();
  for (const tb of doc.querySelectorAll('table')) {
    for (const tr of tb.querySelectorAll('tr')) {
      const cells = [...tr.children].map((c) => normSpace(c.textContent));
      const ni = cells.findIndex((c) => /欠車/.test(c) && /\/\d{2}\/\d{2,3}/.test(c));
      if (ni < 1) continue;
      const num = Number(cells[ni - 1]);
      if (!(num >= 1 && num <= 9) || out.has(num)) continue;
      out.set(num, { num, name: nameFromNameCell(cells[ni]) });
    }
  }
  return [...out.values()].sort((a, b) => a.num - b.num);
}

// 結果ページの着順表 -> 欠車選手 [{num, name}] (着順セルが「欠」/「欠車」)
export function parseScratchedFromResultHtml(html) {
  const doc = new JSDOM(html).window.document;
  for (const tb of doc.querySelectorAll('table')) {
    const rows = [...tb.querySelectorAll('tr')];
    if (!rows.length) continue;
    const head = [...rows[0].children].map((c) => normSpace(c.textContent));
    const ri = head.indexOf('着順'); const ni = head.indexOf('車番'); const pi = head.indexOf('選手名');
    if (ri < 0 || ni < 0) continue;
    const out = [];
    for (const tr of rows.slice(1)) {
      const cells = [...tr.children].map((c) => normSpace(c.textContent));
      const num = Number(cells[ni]);
      if (!(num >= 1 && num <= 9)) continue;
      if (/^欠/.test(cells[ri] || '')) out.push({ num, name: pi >= 0 ? (cells[pi] || '') : '' });
    }
    return out.sort((a, b) => a.num - b.num);
  }
  return [];
}

// race.scratched へマージする (既存は消さない・車番で重複排除)。
// 名前が空なら保存済み出走表 (riders) から補う。戻り値: 新規追加数。
export function mergeScratched(race, list, source) {
  if (!race || !Array.isArray(list) || !list.length) return 0;
  const cur = Array.isArray(race.scratched) ? race.scratched : [];
  const byNum = new Map(cur.map((s) => [Number(s.num), s]));
  const roster = new Map((race.riders || []).map((r) => [Number(r.num), r]));
  let added = 0;
  for (const s of list) {
    const num = Number(s.num);
    if (!(num >= 1 && num <= 9)) continue;
    const name = s.name || (roster.get(num) || {}).name || '';
    if (byNum.has(num)) {
      const ex = byNum.get(num);
      if (!ex.name && name) ex.name = name;
      continue;
    }
    byNum.set(num, { num, name, source: s.source || source, detectedAt: s.detectedAt || new Date().toISOString() });
    added++;
  }
  race.scratched = [...byNum.values()].sort((a, b) => a.num - b.num);
  return added;
}
