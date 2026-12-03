const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function loadTs(file, imports = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => imports[name] ?? require(name), mod, mod.exports);
  return mod.exports;
}

const recommendations = loadTs('lib/recommendation.ts');
test('exchange-rate allocation interpolates 70:30 to 30:70 and clamps outside the range', () => {
  for (const [rate, domestic, position] of [[1100, 0.3, 0], [1200, 0.3, 0], [1275, 0.4, 0.25], [1350, 0.5, 0.5], [1425, 0.6, 0.75], [1500, 0.7, 1], [1600, 0.7, 1]]) {
    const result = recommendations.getExchangeRateAllocation(rate);
    assert.ok(Math.abs(result.domesticShare - domestic) < 1e-12);
    assert.ok(Math.abs(result.overseasShare - (1 - domestic)) < 1e-12);
    assert.equal(result.position, position);
  }
});
const { rankSelectedStocks, allocateWholeShares } = recommendations;
test('net-income PER tracks current price and rejects missing or nonpositive EPS', () => {
  assert.equal(recommendations.getNetIncomePer(100, 20), 5);
  assert.equal(recommendations.getNetIncomePer(120, 20), 6);
  for (const eps of [0, -1, null, undefined, NaN]) {
    assert.equal(recommendations.getNetIncomePer(100, eps), null);
  }
});
const weights = { growth: 0.4, value: 0.4, roe: 0.2 };
const stock = (code, price = 101) => ({
  '종목코드': code, '종목명': code, '현재가': price,
  '성장점수': 0.9, '저평가점수': 0.8, 'ROE점수': 0.7, '종합점수_100': 82,
});

test('empty or unavailable selections never recommend unrelated stocks', () => {
  assert.deepEqual(rankSelectedStocks([stock('A005930')], [], weights), []);
  assert.deepEqual(rankSelectedStocks([stock('A005930')], ['A000660'], weights), []);
});

test('newly selected non-default stock enters scores and missing data has a reason', () => {
  const rows = [stock('A005930'), stock('A123456')];
  assert.deepEqual(rankSelectedStocks(rows, ['A005930', 'A123456'], weights).map(row => row['종목코드']), ['A005930', 'A123456']);
  assert.deepEqual(rankSelectedStocks(rows, ['A123456'], weights).map(row => row['종목코드']), ['A123456']);
  const data = { allRankings: rows, stockUniverse: [...rows, stock('A999999')],
    excludedDetails: [{ '종목명': 'A999999', '사유': '영업이익 데이터 없음' }] };
  assert.deepEqual(recommendations.getUnscoredSelections(data, ['A123456', 'A999999']),
    [{ code: 'A999999', name: 'A999999', reason: '영업이익 데이터 없음' }]);
});

test('missing scores and failed prices are excluded, not treated as zero', () => {
  const rows = [stock('A'), { ...stock('B'), '성장점수': null }];
  assert.deepEqual(rankSelectedStocks(rows, ['A', 'B'], weights).map(row => row['종목코드']), ['A']);
  assert.equal(allocateWholeShares([{ ...stock('A'), priceFallback: true }], 1000).allocations.length, 0);
});

test('valuation exclusion is shown and cannot leak a stock into recommendations', () => {
  const row = { ...stock('A'), '가치평가제외사유': '2028년 전망 EPS 없음 (다른 연도 대체 안 함)' };
  const data = { allRankings: [row], stockUniverse: [row], excludedDetails: [] };
  assert.deepEqual(rankSelectedStocks([row], ['A'], weights), []);
  assert.equal(recommendations.getUnscoredSelections(data, ['A'])[0].reason, row['가치평가제외사유']);
});

test('exclusions only include selected stocks and preserve unknown historical causes', () => {
  const a = stock('A'); const b = stock('B'); const c = { ...stock('C'), priceFallback: true };
  const data = { allRankings: [c], stockUniverse: [a,b,c], excludedDetails: [
    {'종목코드':'A', '종목명':'A','사유':'실적·전망 데이터 부족 또는 원본 조회·파싱 실패'},
    {'종목코드':'B', '종목명':'B','사유':'수집 실패: 원본 요청 실패'}] };
  const selected = recommendations.getExcludedSelections(data, ['A','C']);
  assert.deepEqual(selected.map(r=>r.code), ['A','C']);
  assert.ok(selected[0].reason.startsWith('원인 미확인:'));
  assert.ok(selected[1].reason.startsWith('가격 미갱신:'));
  assert.deepEqual(recommendations.getExcludedSelections(data, []), []);
  const React = require('react');
  const { renderToString } = require('react-dom/server');
  const { DashboardApp } = loadTs('components/dashboard-app.tsx', {'@/lib/recommendation':recommendations});
  const html = renderToString(React.createElement(DashboardApp, {data: {...data, profile:'균형형',
    selectionPresets:{}, selectedGicodes:['A'], exchangeRate:{value:1350}, domesticDataMeta:{}}}));
  const section = html.slice(html.indexOf('<h2>선택한 종목의 분석'));
  const [visible, collapsed] = section.split('<details class="excluded-group">');
  assert.ok(visible.includes('<strong>A</strong>'));
  assert.ok(!visible.includes('<strong>B</strong>'));
  assert.ok(collapsed.includes('전체 시장 제외 현황'));
  assert.ok(collapsed.includes('수집 실패: 원본 요청 실패'));
  assert.ok(!section.includes('<details class="excluded-group" open'));
});

test('whole-share allocation never exceeds the budget', () => {
  const rows = [stock('A', 101), stock('B', 157), stock('C', 701)];
  for (const budget of [0, 1, 100, 1000, 10000, 10000000]) {
    const { allocations, remaining } = allocateWholeShares(rows, budget);
    const spent = allocations.reduce((sum, row) => sum + row.shares * row.price, 0);
    assert.ok(allocations.every(row => Number.isInteger(row.shares) && row.shares >= 0));
    assert.ok(spent <= budget);
    assert.equal(spent + remaining, budget);
    assert.ok(remaining < 101);
  }
});

test('zero, missing and stale prices never create invalid allocations', () => {
  const rows = [stock('A', 0), stock('B', null), { ...stock('C'), priceFallback: true }];
  assert.deepEqual(allocateWholeShares(rows, 1000), { allocations: [], remaining: 1000 });
});

test('recommendation page renders without auth or portfolio storage', () => {
  const React = require('react');
  const { renderToString } = require('react-dom/server');
  const { DashboardApp } = loadTs('components/dashboard-app.tsx', { '@/lib/recommendation': recommendations });
  const data = { profile: '균형형', allRankings: [], stockUniverse: [], selectionPresets: {}, selectedGicodes: [],
    exchangeRate: { value: 1400 }, excludedDetails: [], domesticDataMeta: {} };
  const html = renderToString(React.createElement(DashboardApp, { data }));
  assert.match(html, /투자 예정 금액/);
  assert.match(html, /종목을 선택하면/);
  for (const removed of ['구글로 로그인', '내 포트 관리', '장바구니', '거래 입력', '로그아웃']) {
    assert.ok(!html.includes(removed), removed);
  }
});

test('real snapshot scores a stock outside the old representative presets in the comparison table', () => {
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/data/dashboard_data.json'), 'utf8'));
  const oldCodes = new Set(['기본 관심 종목', '코스피 대표 30개', '코스닥 대표 20개']
    .flatMap(name => data.selectionPresets[name] ?? []));
  const candidate = rankSelectedStocks(data.allRankings, data.stockUniverse.map(row => row['종목코드']), weights)
    .find(row => !oldCodes.has(row['종목코드']) && /^[가-힣A-Za-z0-9 ]+$/.test(row['종목명']));
  assert.ok(candidate, 'snapshot must contain scored stocks beyond the old fixed list');
  data.selectedGicodes = [candidate['종목코드']];
  data.selectionPresets = {};
  const React = require('react');
  const { renderToString } = require('react-dom/server');
  const { DashboardApp } = loadTs('components/dashboard-app.tsx', { '@/lib/recommendation': recommendations });
  const html = renderToString(React.createElement(DashboardApp, { data }));
  assert.ok(html.includes(`class="heatmap-row"><strong>${candidate['종목명']}</strong>`));
  assert.ok(!html.includes('전망 배수'));
  for (const label of ['순이익 PER', '주당 영업이익', '주당 당기순이익', '배당성향']) assert.ok(html.includes(label));
});

test('dividend zero remains zero and unavailable card values are not invented', () => {
  const React = require('react');
  const { renderToString } = require('react-dom/server');
  const { DashboardApp } = loadTs('components/dashboard-app.tsx', { '@/lib/recommendation': recommendations });
  const row = { ...stock('A123456'), '전년도배당성향': 0, '배당성향_기준연도': 2025, 'EPS_기준연도': 2028 };
  const data = { profile: '균형형', allRankings: [row], stockUniverse: [row], selectionPresets: {},
    selectedGicodes: ['A123456'], exchangeRate: { value: 1350 }, excludedDetails: [], domesticDataMeta: {} };
  const html = renderToString(React.createElement(DashboardApp, { data }));
  assert.ok(html.includes('0.00%'));
  assert.ok(html.includes('>—</strong>'));
  assert.ok(!html.includes('NaN'));
});
