import type { DashboardData } from "./get-dashboard-data";

type Ranking = DashboardData["allRankings"][number];
type Weights = { growth: number; value: number; roe: number };

export function getNetIncomePer(price: number | null | undefined, eps: number | null | undefined) {
  return typeof price === "number" && Number.isFinite(price) && price > 0 &&
    typeof eps === "number" && Number.isFinite(eps) && eps > 0 ? price / eps : null;
}

export function getUnscoredSelections(data: DashboardData, codes: string[]) {
  const scored = new Set(rankSelectedStocks(data.allRankings, codes, { growth: 1, value: 0, roe: 0 })
    .map(row => row["종목코드"]));
  const reasons = new Map<string, string>();
  for (const row of data.excludedDetails ?? []) {
    const raw = row["사유"];
    const reason = !raw || raw === "실적·전망 데이터 부족 또는 원본 조회·파싱 실패"
      ? "원인 미확인: 과거 수집 결과에서 데이터 부족과 오류가 구분되지 않음 (재확인 필요)" : raw;
    reasons.set(row["종목코드"] ?? row["종목명"], reason);
  }
  for (const row of data.allRankings) {
    if (row["가치평가제외사유"]) reasons.set(row["종목코드"], row["가치평가제외사유"]);
  }
  const selected = new Set(codes);
  return data.stockUniverse.filter(row => selected.has(row["종목코드"]) && !scored.has(row["종목코드"]))
    .map(row => ({ code: row["종목코드"], name: row["종목명"],
      reason: reasons.get(row["종목코드"]) ?? reasons.get(row["종목명"]) ?? "점수 계산 불가: 성장·가치·ROE 지표 확인 필요" }));
}

export function getExcludedSelections(data: DashboardData, codes: string[]) {
  const missing = getUnscoredSelections(data, codes);
  const seen = new Set(missing.map(row => row.code));
  const selected = new Set(codes);
  for (const row of data.allRankings) {
    if (selected.has(row["종목코드"]) && !seen.has(row["종목코드"]) &&
        (row.priceFallback === true || !Number.isFinite(row["현재가"]) || (row["현재가"] ?? 0) <= 0)) {
      missing.push({ code: row["종목코드"], name: row["종목명"], reason: "가격 미갱신: 점수는 표시하지만 추천 배분에서 제외" });
    }
  }
  return missing;
}

export function getExchangeRateAllocation(exchangeRate: number) {
  const rate = Number.isFinite(exchangeRate) ? exchangeRate : 1350;
  const position = Math.min(1, Math.max(0, (rate - 1200) / 300));
  const domesticShare = 0.3 + position * 0.4;
  return { position, domesticShare, overseasShare: 1 - domesticShare };
}

export function rankSelectedStocks(rows: Ranking[], codes: string[], weights: Weights) {
  const selected = new Set(codes);
  return rows
    .filter((row) => selected.has(row["종목코드"]) && !row["가치평가제외사유"] &&
      [row["성장점수"], row["저평가점수"], row["ROE점수"]].every(
        (value) => typeof value === "number" && Number.isFinite(value)
      ))
    .map((row) => ({
      ...row,
      "종합점수_100": (row["성장점수"] * weights.growth +
        row["저평가점수"] * weights.value + (row["ROE점수"] ?? 0) * weights.roe) * 100,
    }))
    .sort((a, b) => b["종합점수_100"] - a["종합점수_100"])
    .map((row, index) => ({ ...row, "랭킹": index + 1 }));
}

export function allocateWholeShares(rows: Ranking[], budget: number) {
  const safeBudget = Number.isFinite(budget) ? Math.max(0, Math.floor(budget)) : 0;
  const eligible = rows.filter((row) =>
    Number.isFinite(row["현재가"]) && (row["현재가"] ?? 0) > 0 &&
    row.priceFallback !== true && row["종합점수_100"] > 0
  ).slice(0, 10);
  const totalScore = eligible.reduce((sum, row) => sum + row["종합점수_100"] ** 2, 0);
  const allocations = eligible.map((row) => {
    const weight = row["종합점수_100"] ** 2 / totalScore;
    const price = row["현재가"]!;
    return { row, weightPct: weight * 100, price, shares: Math.floor(safeBudget * weight / price) };
  });
  let remaining = safeBudget - allocations.reduce((sum, item) => sum + item.shares * item.price, 0);
  let allocated = true;
  while (allocated) {
    allocated = false;
    for (const item of allocations) {
      if (item.price <= remaining) {
        item.shares += 1;
        remaining -= item.price;
        allocated = true;
      }
    }
  }
  return { allocations, remaining };
}
