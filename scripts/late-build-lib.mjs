// ============================================================
// 並び取得後の後付け構築 (2026-12-28 ユーザー指示
// 「厳選（目安2位）版を表示できず、現行版を表示しています。
//   と出てるけど拾えますよね？」)
// ------------------------------------------------------------
// ミッドナイト場は朝生成時点で並び未公開のことがあり、展開
// シミュレーションが組めず厳選（目安2位）版・理屈版が
// fallback='sim-unavailable' のまま公開される。並び自体は
// 結果更新 (30分ごと) の backfillLineup で後から補完されるが、
// 版の構築までは行われていなかった。
//
// 本モジュールは、並びが補完された未発走レースについて、
// 欠けている厳選（目安2位）版と理屈版だけを構築して追加する。
// 本線の公開済み買い目 (plans / plansTan / plansPM / wide /
// gensenPicks / 本線側の各差し替え記録) は一切変更しない。
//
// 構築方法: レースの複製 (clone) 上で朝生成と同じ順序の
// 構築チェーンを回し、厳選（目安2位）版・理屈版に属する
// フィールドだけを公開データへ写し戻す (ホワイトリスト方式)。
// 本線側の差し替え (観察型・中盤1・2・追加3種・目安2位対・
// 本線単パターン・本線単軸) は対象版の入力にならないため clone でも
// 回さない。理屈版厳選の土台である厳選T10は、朝生成時点では
// 脚質差替より前の形のため、clone では脚質形の影
// (stylePersonality.mainTan.shadowTanOrders) に戻してから
// チェーンを回す (公開済みの本線単自体は変えない)。
// 開催最終日切替は呼び出し側の既存ステップが後段で適用する。
// 先頭→番手差替 (2026-12-29〜、prediction.lineDecision) も同様で、
// clone 上では朝生成と同じ順序で回すが、写し戻すのは理屈版単の
// パートだけにする。厳選版単は最終日切替→番手差替の後にライン形が
// 番手形を置き換える順序のため、clone の厳選版単はライン差替前の
// 形に戻して写し、呼び出し側の後段ステップで適用する。本線単・
// 本線複のライン差替も clone では回るがホワイトリスト外のため
// 公開済み本線は変わらず、呼び出し側の後段ステップが未発走分へ
// 適用する (記録が消えたり二重適用になったりしない)。
//
// 追加した版は prediction.lateBuild に記録し、表示側に
// 「並び取得後に構築」の通知ラベルを出す。新しい区分値
// (portion 等) は足さない。
//
// 呼び出し側の条件: 当日・未発走・結果なしのレースだけに
// 呼ぶこと (発走済み・過去日は触らない)。
// 表示側リポジトリにも同一ファイルを置く (30分ごとの結果更新は
// 表示側で走るため)。odds-lib.mjs / pm-lib.mjs も表示側へ
// 同期済み。生成側で構築ロジックを変えたら表示側へも同期すること。
// ============================================================
import {
  gensenScenarioSim,
  applyRikutsuGensenTan,
  applyT10ExcludeMain,
  applyRikutsuGensenEOrder,
  applyGensenSimMain,
  applyRikutsuGensenABasis,
  applyGensenMeyasu2,
  applyGensenFukuKarame,
  applyStylePersonality,
  applyPatternGuarantee,
  applyThinReturn,
  applyLineDecision,
  applyLeaderBantePairFuku,
  applyYoungLineTan,
  applyTenkai,
  applyMixed,
} from './odds-lib.mjs';
import { buildPlansRikutsu } from './pm-lib.mjs';

export const LATE_BUILD_FROM = '2026-12-28';
export const LATE_BUILD_LABEL = '並び取得後に構築';

const isSimFallback = (rec) =>
  !!rec && rec.applied === false && rec.fallback === 'sim-unavailable';

// 複合記録 (gensenFukuKarame 等) の対象版パートだけを写し戻す。
// 本線パートは公開済みのまま残し、トップレベルの applied は
// 全パートから再計算する。
function mergeRecordParts(p, cloneP, key, partKeys) {
  const cloneRec = cloneP[key];
  if (!cloneRec) return;
  const cur = p[key] && typeof p[key] === 'object' ? p[key] : null;
  const next = cur ? { ...cur } : { form: cloneRec.form, from: cloneRec.from };
  for (const part of partKeys) {
    if (cloneRec[part] !== undefined) next[part] = structuredClone(cloneRec[part]);
  }
  const parts = Object.values(next).filter(
    (v) => v && typeof v === 'object' && 'applied' in v);
  next.applied = parts.some((v) => v.applied);
  p[key] = next;
}

// 欠けている版だけを構築して追加する。構築できた版の名前の
// 配列 (['gensenMeyasu2', 'rikutsu'] の部分集合) を返す。
// 対象でない・構築できない場合は空配列で、データは変えない。
export function applyLateBuildMissingVersions(race, dateStr, nowIso = null) {
  const p = race && race.prediction;
  if (!p || typeof dateStr !== 'string' || dateStr < LATE_BUILD_FROM) return [];
  if (race.result) return [];
  if (!Array.isArray(race.lineup) || !race.lineup.length) return [];
  const needGensen2 = isSimFallback(p.gensenMeyasu2);
  const needRikutsu = isSimFallback(p.rikutsu);
  // 直感力版 (2026-12-29〜) は sim 不要で並びだけあれば構築できる
  const needTenkai = !!p.tenkai && p.tenkai.applied === false &&
    p.tenkai.fallback === 'lineup-unavailable';
  // 最終形態版 (2026-12-30〜) は4版の買い目だけが材料
  const needMixed = dateStr >= '2026-12-30' &&
    (!p.mixed || (p.mixed.applied === false &&
      p.mixed.fallback === 'versions-unavailable'));
  if (!needGensen2 && !needRikutsu && !needTenkai && !needMixed) return [];

  let sim = null;
  try { sim = gensenScenarioSim(race); } catch { sim = null; }
  if (!sim && !needTenkai && !needMixed) return [];
  if (!sim) {
    // sim が組めなくても直感力版・最終形態版だけは追加する
    // (既存版は触らない)
    const builtOnly = [];
    if (needTenkai && applyTenkai(race, dateStr)) builtOnly.push('tenkai');
    if (needMixed && applyMixed(race, dateStr)) builtOnly.push('mixed');
    if (!builtOnly.length) return [];
    const prev = p.lateBuild && Array.isArray(p.lateBuild.versions)
      ? p.lateBuild.versions : [];
    p.lateBuild = {
      applied: true, form: 'lineup-late-build', label: LATE_BUILD_LABEL,
      at: nowIso || new Date().toISOString(),
      versions: [...new Set([...prev, ...builtOnly])],
      from: LATE_BUILD_FROM,
    };
    return builtOnly;
  }

  const clone = structuredClone(race);
  const cp = clone.prediction;

  // 理屈版の土台プラン (朝生成の buildPlans 内と同じ構築)
  if (needRikutsu) {
    const rk = buildPlansRikutsu(clone.riders, sim);
    if (rk) {
      cp.plansRikutsu = rk.plans;
      cp.plansTanRikutsu = rk.plansTan;
      cp.wideRikutsu = rk.wide;
      cp.rikutsu = { applied: true, form: 'rikutsu-3types' };
    }
  }

  // 理屈版厳選の土台は脚質差替前の厳選T10 (朝生成の順序に合わせる)
  const styleShadow = cp.stylePersonality && cp.stylePersonality.mainTan &&
    cp.stylePersonality.mainTan.applied &&
    Array.isArray(cp.stylePersonality.mainTan.shadowTanOrders) &&
    cp.stylePersonality.mainTan.shadowTanOrders.length === 12
    ? cp.stylePersonality.mainTan.shadowTanOrders : null;
  if (styleShadow && cp.gensenPicks && cp.gensenPicks.tanOrders) {
    cp.gensenPicks.tanOrders.hit = [...styleShadow];
  }

  // 朝生成と同じ順序で、対象版に関わる構築だけを clone 上で回す
  applyRikutsuGensenTan(clone, dateStr);
  applyT10ExcludeMain(clone, dateStr);
  applyRikutsuGensenEOrder(clone, dateStr);
  applyGensenSimMain(clone, dateStr);
  applyRikutsuGensenABasis(clone, dateStr);
  applyGensenMeyasu2(clone, dateStr);
  applyGensenFukuKarame(clone, dateStr);
  applyStylePersonality(clone, dateStr);
  applyPatternGuarantee(clone, dateStr);
  applyThinReturn(clone, dateStr);
  applyLineDecision(clone, dateStr);
  applyLeaderBantePairFuku(clone, dateStr);
  applyYoungLineTan(clone, dateStr);
  // 厳選版単は若ライン差替前→ライン差替前の形に戻してから写す
  // (上記コメント参照)
  const ylMey = cp.youngLineTan && cp.youngLineTan.meyasu2Tan &&
    cp.youngLineTan.meyasu2Tan.applied ? cp.youngLineTan.meyasu2Tan : null;
  if (ylMey && cp.gensenMeyasu2 && Array.isArray(ylMey.shadowTanOrders))
    cp.gensenMeyasu2.tanOrders = [...ylMey.shadowTanOrders];
  const ldMey = cp.lineDecision && cp.lineDecision.meyasu2Tan &&
    cp.lineDecision.meyasu2Tan.applied ? cp.lineDecision.meyasu2Tan : null;
  if (ldMey && cp.gensenMeyasu2 && Array.isArray(ldMey.shadowTanOrders))
    cp.gensenMeyasu2.tanOrders = [...ldMey.shadowTanOrders];

  const built = [];

  if (needRikutsu && cp.rikutsu && cp.rikutsu.applied) {
    for (const key of [
      'plansRikutsu', 'plansTanRikutsu', 'wideRikutsu', 'rikutsu',
      'gensenTanRikutsu', 'rikutsuGensen',
      'shadowRikutsuGensenOld', 'rikutsuGensenExclude',
      'shadowRikutsuGensenEOrderOld', 'rikutsuGensenEOrder',
      'shadowRikutsuGensenSimOld', 'rikutsuGensenSim',
      'shadowRikutsuGensenABasisOld', 'rikutsuGensenABasis',
      'gensenFukuRikutsu',
    ]) {
      if (cp[key] !== undefined) p[key] = structuredClone(cp[key]);
    }
    mergeRecordParts(p, cp, 'gensenFukuKarame', ['rikutsu']);
    mergeRecordParts(p, cp, 'stylePersonality', ['rikutsuFuku']);
    mergeRecordParts(p, cp, 'thinReturn', ['rikutsuTan']);
    mergeRecordParts(p, cp, 'lineDecision', ['rikutsuTan']);
    built.push('rikutsu');
  }

  if (needGensen2 && cp.gensenMeyasu2 && cp.gensenMeyasu2.applied) {
    p.gensenMeyasu2 = structuredClone(cp.gensenMeyasu2);
    mergeRecordParts(p, cp, 'gensenFukuKarame', ['meyasu2']);
    mergeRecordParts(p, cp, 'patternGuarantee', ['meyasu2Tan']);
    mergeRecordParts(p, cp, 'thinReturn', ['meyasu2Fuku']);
    built.push('gensenMeyasu2');
  }

  if (needTenkai && applyTenkai(race, dateStr)) built.push('tenkai');
  // 最終形態版は写し戻した4版から構築する (呼び出し側の後段
  // 差し替え後は fetch-results 側で最終形に再構築される)
  if (needMixed && applyMixed(race, dateStr)) built.push('mixed');

  if (built.length) {
    const prev = p.lateBuild && Array.isArray(p.lateBuild.versions)
      ? p.lateBuild.versions : [];
    p.lateBuild = {
      applied: true,
      form: 'lineup-late-build',
      label: LATE_BUILD_LABEL,
      at: nowIso || new Date().toISOString(),
      versions: [...new Set([...prev, ...built])],
      from: LATE_BUILD_FROM,
    };
  }
  return built;
}
