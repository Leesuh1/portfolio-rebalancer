"use client";

import type { CSSProperties } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DashboardData } from "@/lib/get-dashboard-data";
import { allocateWholeShares, rankSelectedStocks, getExchangeRateAllocation, getExcludedSelections, getNetIncomePer } from "@/lib/recommendation";

type Props = { data: DashboardData };

const profileLabels = ["안정형", "밸런스형", "공격형"] as const;
const assetClassLabels = ["현금/예적금/채권", "금", "가상자산", "주식"] as const;
const portfolioSegmentPalette: string[] = ["#3182f6", "#4f95f8", "#69a6fb", "#84b6fc", "#9dc5fd", "#b4d3fe", "#c7defe", "#d8e8ff", "#e6f1ff", "#f0f7ff"];
const presetOrder = [
  "기본 관심 종목",
  "코스피 대표 30개",
  "코스닥 대표 20개",
  "코스피 전체",
  "코스닥 전체",
  "코스피+코스닥 전체"
] as const;
const profileWeights = {
  안정형: { growth: 0.2, value: 0.5, roe: 0.3 },
  밸런스형: { growth: 0.4, value: 0.4, roe: 0.2 },
  공격형: { growth: 0.6, value: 0.3, roe: 0.1 }
} as const;
const totalAssetMax = 1_000_000_000;
const visiblePickerLimit = 100;
const assetAllocationPresets = {
  안정형: {
    "현금/예적금/채권": 50,
    금: 20,
    가상자산: 0,
    주식: 30,
  },
  밸런스형: {
    "현금/예적금/채권": 30,
    금: 10,
    가상자산: 10,
    주식: 50,
  },
  공격형: {
    "현금/예적금/채권": 20,
    금: 0,
    가상자산: 20,
    주식: 60,
  },
} as const satisfies Record<
  (typeof profileLabels)[number],
  Record<(typeof assetClassLabels)[number], number>
>;


function formatCurrency(value: number) {
  return new Intl.NumberFormat("ko-KR", {
    style: "currency",
    currency: "KRW",
    maximumFractionDigits: 0
  }).format(value);
}


function formatNumber(value: number) {
  return new Intl.NumberFormat("ko-KR").format(value);
}


function formatScore(value: number) {
  return value.toFixed(1);
}


function formatDateTimeLabel(value: string | null | undefined) {
  if (!value) {
    return "-";
  }
  const compactDate = value.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compactDate) {
    return `${compactDate[1]}-${compactDate[2]}-${compactDate[3]}`;
  }
  const parseableDate = new Date(value);
  if (!Number.isNaN(parseableDate.getTime()) && (value.includes("T") || /[+-]\d{2}:\d{2}$/.test(value) || value.endsWith("Z"))) {
    return new Intl.DateTimeFormat("ko-KR", {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .format(parseableDate)
      .replace(/\. /g, "-")
      .replace(/\.$/, "")
      .replace(", ", " ");
  }
  const normalized = value.replace("T", " ");
  const isoLike = normalized.match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/);
  if (isoLike) {
    return `${isoLike[1]} ${isoLike[2]}`;
  }
  if (value.length === 16 && value.includes("-")) {
    return value;
  }
  return value;
}


function clampAsset(value: number) {
  return Math.min(totalAssetMax, Math.max(0, value));
}


function buildDonutStyle(segments: Array<{ value: number; color: string }>) {
  const total = segments.reduce((sum, item) => sum + item.value, 0);
  if (total <= 0) {
    return { background: "conic-gradient(#e5e8eb 0deg 360deg)" } satisfies CSSProperties;
  }

  let angle = 0;
  const parts = segments.map((segment) => {
    const span = (segment.value / total) * 360;
    const start = angle;
    angle += span;
    return `${segment.color} ${start}deg ${angle}deg`;
  });

  return {
    background: `conic-gradient(${parts.join(", ")})`
  } satisfies CSSProperties;
}


function arraysEqualAsSet(left: string[], right: string[]) {
  if (left.length !== right.length) {
    return false;
  }
  const leftSet = new Set(left);
  return right.every((item) => leftSet.has(item));
}


function getStyleLabel(growthScore: number, valueScore: number) {
  if (growthScore >= 0.6 && valueScore >= 0.6) {
    return "고성장 저평가";
  }
  if (growthScore >= 0.6) {
    return "성장형";
  }
  if (valueScore >= 0.6) {
    return "가치형";
  }
  return "균형 관찰형";
}


function normalizeProfileLabel(value: string | null | undefined): typeof profileLabels[number] {
  if (value === "균형형") {
    return "밸런스형";
  }
  if (value && profileLabels.includes(value as (typeof profileLabels)[number])) {
    return value as (typeof profileLabels)[number];
  }
  return "밸런스형";
}


export function DashboardApp({ data }: Props) {
  const stockUniverse = data.stockUniverse ?? [];
  const selectionPresets = data.selectionPresets ?? {};
  const defaultSelection = selectionPresets["기본 관심 종목"] ?? data.selectedGicodes ?? [];
  const [selectedCodes, setSelectedCodes] = useState<string[]>(defaultSelection);
  const [profile, setProfile] = useState<typeof profileLabels[number]>(normalizeProfileLabel(data.profile));
  const [totalAsset, setTotalAsset] = useState(10_000_000);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const controlPanelRef = useRef<HTMLElement | null>(null);
  const portfolioPieRef = useRef<HTMLElement | null>(null);
  const factorMapRef = useRef<HTMLElement | null>(null);
  const [portfolioListHeight, setPortfolioListHeight] = useState<number | null>(null);
  const [factorPanelHeight, setFactorPanelHeight] = useState<number | null>(null);
  const activeWeights = profileWeights[profile];
  const activeAssetAllocation = assetAllocationPresets[profile];
  const exchangeRate = Number.isFinite(data.exchangeRate?.value) && data.exchangeRate.value > 0
    ? data.exchangeRate.value : 1400;
  const exchangeRateUpdatedAt = data.exchangeRate?.updatedAt;
  const domesticPriceUpdatedAt = data.domesticDataMeta?.priceUpdatedAt;
  const domesticForecastUpdatedAt = data.domesticDataMeta?.forecastUpdatedAt;
  const externalPriceUpdatedAt = data.externalDataMeta?.priceUpdatedAt;
  const fallbackCount = data.domesticDataMeta?.priceFallbackCount ?? 0;
  const domesticPriceFallbackNotice = fallbackCount > 0
    ? `가격 미갱신 ${fallbackCount}종목: 이전 가격을 보존하며 추천 배분에서 제외합니다.` : null;
  const { domesticShare: domesticPreference, position: exchangeRatePosition } = getExchangeRateAllocation(exchangeRate);
  const cashBondPct = activeAssetAllocation["현금/예적금/채권"];
  const stockPct = activeAssetAllocation.주식;
  const domesticStockPct = stockPct * domesticPreference;
  const overseasStockPct = stockPct - domesticStockPct;
  const krwCashPct = cashBondPct * domesticPreference;
  const usdCashPct = cashBondPct - krwCashPct;
  const allocationBaseAmount = totalAsset;
  const domesticStockBudget = Math.round(totalAsset * domesticStockPct / 100);

  const orderedPresetNames = useMemo(() => [
    ...presetOrder.filter((name) => name in selectionPresets),
    ...Object.keys(selectionPresets).filter((name) => !presetOrder.includes(name as typeof presetOrder[number])),
  ], [selectionPresets]);
  const activePresetName = orderedPresetNames.find((name) =>
    arraysEqualAsSet(selectedCodes, selectionPresets[name])) ?? null;
  const selectedChipCollapsed = ["코스피 전체", "코스닥 전체", "코스피+코스닥 전체"].includes(activePresetName ?? "");
  const recalculatedRankings = useMemo(
    () => rankSelectedStocks(data.allRankings, selectedCodes, activeWeights),
    [data.allRankings, selectedCodes, activeWeights]
  );
  const selectedExclusions = useMemo(() => getExcludedSelections(data, selectedCodes), [data, selectedCodes]);
  const marketExclusions = useMemo(() => getExcludedSelections(data, stockUniverse.map(row => row["종목코드"])), [data, stockUniverse]);
  const scoredCodes = useMemo(() => new Set(rankSelectedStocks(data.allRankings,
    stockUniverse.map(row => row["종목코드"]), activeWeights).map(row => row["종목코드"])),
    [data.allRankings, stockUniverse, activeWeights]);
  const allocation = useMemo(
    () => allocateWholeShares(recalculatedRankings, domesticStockBudget),
    [recalculatedRankings, domesticStockBudget]
  );
  const visiblePortfolio = useMemo(() => allocation.allocations.map(({ row, shares, price, weightPct }) => ({
    code: row["종목코드"],
    name: row["종목명"],
    score100: row["종합점수_100"],
    weightPct,
    targetAmount: shares * price,
    targetShares: shares,
    currentPrice: price,
    priceAsOf: row.priceAsOf,
    style: getStyleLabel(row["성장점수"], row["저평가점수"]),
    roe: row["ROE"] ?? 0,
    operatingGrowth: row["영업이익_3Y성장률"] ?? 0,
    netGrowth: row["순이익_3Y성장률"] ?? 0,
    netPer: getNetIncomePer(price, row["전망EPS"]),
    eps: row["전망EPS"],
    epsYear: row["EPS_기준연도"],
    operatingPerShare: row["전망주당영업이익"],
    operatingYear: row["주당영업이익_기준연도"],
    issuedShares: row["총발행주식수"],
    sharesCheckedAt: row["발행주식수조회시각"],
    dividendPayout: row["전년도배당성향"],
    dividendYear: row["배당성향_기준연도"],
  })), [allocation]);
  const portfolioChartSegments = visiblePortfolio.map((item, index) => ({
    value: item.weightPct, color: portfolioSegmentPalette[index % portfolioSegmentPalette.length],
  }));

  const selectedStocks = useMemo(() => {
    return stockUniverse
      .filter((item) => selectedCodes.includes(item["종목코드"]))
      .sort((a, b) => {
        const aRank = Number(a["통합시총순위"] ?? 999999);
        const bRank = Number(b["통합시총순위"] ?? 999999);
        if (aRank !== bRank) {
          return aRank - bRank;
        }
        return a["종목명"].localeCompare(b["종목명"], "ko");
      });
  }, [selectedCodes, stockUniverse]);

  const filteredStocks = useMemo(() => {
    const normalized = searchTerm.trim().toLowerCase();
    return [...stockUniverse]
      .filter((item) => {
        const matchesSearch =
          !normalized ||
          item["종목명"].toLowerCase().includes(normalized) ||
          item["종목코드"].toLowerCase().includes(normalized);
        const matchesSelected = !selectedOnly || selectedCodes.includes(item["종목코드"]);
        return matchesSearch && matchesSelected;
      })
      .sort((a, b) => {
        const aSelected = selectedCodes.includes(a["종목코드"]) ? 1 : 0;
        const bSelected = selectedCodes.includes(b["종목코드"]) ? 1 : 0;
        if (aSelected !== bSelected) {
          return bSelected - aSelected;
        }
        const aRank = Number(a["통합시총순위"] ?? 999999);
        const bRank = Number(b["통합시총순위"] ?? 999999);
        if (aRank !== bRank) {
          return aRank - bRank;
        }
        return a["종목명"].localeCompare(b["종목명"], "ko");
      });
  }, [searchTerm, selectedCodes, selectedOnly, stockUniverse]);

  const visiblePickerStocks = filteredStocks.slice(0, visiblePickerLimit);
  const hiddenPickerCount = Math.max(0, filteredStocks.length - visiblePickerStocks.length);

  const presetCoverage = useMemo(() => {
    const scored = new Set(recalculatedRankings.map((item) => item["종목코드"]));
    return {
      selected: selectedCodes.length,
      scored: selectedCodes.filter((code) => scored.has(code)).length
    };
  }, [recalculatedRankings, selectedCodes]);


  const allocationSummaryRows = assetClassLabels.map((label) => {
    const pct = activeAssetAllocation[label];
    const amount = Math.round(allocationBaseAmount * (pct / 100));
    return {
      key: label,
      label,
      pct,
      amount,
      accent:
        label === "주식"
          ? "positive"
          : label === "가상자산"
            ? "negative"
            : "neutral",
    };
  });
  const allocationDonutSegments = allocationSummaryRows.map((item) => ({
    value: item.amount,
    color:
      item.key === "주식"
        ? "#ff8da1"
        : item.key === "가상자산"
          ? "#7fb0ff"
          : item.key === "금"
            ? "#f0c36d"
            : "#8aa0b8",
  }));
  const allocationDetailRows = [
    {
      key: "krw-cash",
      label: "원화 현금 비중",
      pct: krwCashPct,
      amount: Math.round(allocationBaseAmount * (krwCashPct / 100)),
      direction: "positive" as const,
      note: "현금/예적금/채권 자산군 안에서 원화 현금으로 배분",
    },
    {
      key: "usd-cash",
      label: "달러 현금 비중",
      pct: usdCashPct,
      amount: Math.round(allocationBaseAmount * (usdCashPct / 100)),
      direction: "negative" as const,
      note: "현금/예적금/채권 자산군 안에서 달러 현금으로 배분",
    },
    {
      key: "domestic-stock",
      label: "한국주식 비중",
      pct: domesticStockPct,
      amount: domesticStockBudget,
      direction: "positive" as const,
      note: "주식 자산군 안에서 환율을 반영하여 국내주식 배분",
    },
    {
      key: "overseas-stock",
      label: "미국주식 비중",
      pct: overseasStockPct,
      amount: Math.round(allocationBaseAmount * (overseasStockPct / 100)),
      direction: "negative" as const,
      note: "주식 자산군 안에서 환율을 반영하여 미국주식 배분",
    },
  ];

  const factorQuadrants = useMemo(() => {
    const sourceRows = selectedChipCollapsed
      ? []
      : recalculatedRankings.filter((item) => selectedCodes.includes(item["종목코드"]));
    const groups = {
      highHigh: [] as typeof recalculatedRankings,
      growth: [] as typeof recalculatedRankings,
      value: [] as typeof recalculatedRankings,
      neutral: [] as typeof recalculatedRankings
    };

    sourceRows.forEach((item) => {
      if (item["성장점수"] >= 0.6 && item["저평가점수"] >= 0.6) groups.highHigh.push(item);
      else if (item["성장점수"] >= 0.6) groups.growth.push(item);
      else if (item["저평가점수"] >= 0.6) groups.value.push(item);
      else groups.neutral.push(item);
    });

    return groups;
  }, [recalculatedRankings, selectedChipCollapsed, selectedCodes]);

  const selectedFactorRows = useMemo(() => {
    if (selectedChipCollapsed) {
      return [];
    }
    return recalculatedRankings.filter((item) => selectedCodes.includes(item["종목코드"]));
  }, [recalculatedRankings, selectedChipCollapsed, selectedCodes]);


  const groupedExcluded = useMemo(() => {
    const grouped = new Map<string, string[]>();
    for (const item of marketExclusions) {
      const reason = item.reason;
      const current = grouped.get(reason) ?? [];
      current.push(item.name);
      grouped.set(reason, current);
    }

    return [...grouped.entries()].map(([reason, names]) => ({
      reason,
      names: [...new Set(names)].sort((a, b) => a.localeCompare(b, "ko")),
    }));
  }, [marketExclusions]);


  useEffect(() => {
    const syncHeights = () => {
      setPortfolioListHeight(portfolioPieRef.current?.offsetHeight ?? null);
      setFactorPanelHeight(factorMapRef.current?.offsetHeight ?? null);
    };

    const frame = window.requestAnimationFrame(syncHeights);
    const observer = new ResizeObserver(() => syncHeights());
    if (portfolioPieRef.current) {
      observer.observe(portfolioPieRef.current);
    }
    if (factorMapRef.current) {
      observer.observe(factorMapRef.current);
    }
    window.addEventListener("resize", syncHeights);

    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", syncHeights);
    };
  }, [selectedCodes.length, visiblePortfolio.length, selectedFactorRows.length, selectedChipCollapsed ]);


  const applyPreset = (name: string) => {
    setSelectedCodes(selectionPresets[name] ?? []);
    setSearchTerm("");
    setSelectedOnly(false);
  };
  const toggleCode = (code: string) => setSelectedCodes((codes) =>
    codes.includes(code) ? codes.filter((item) => item !== code) : [...codes, code]
  );

  return (
    <main className="page-shell">
      <section className="hero simple-hero">
        <div className="hero-main">
          <div className="hero-topbar"><div className="hero-brand">
            <p className="eyebrow">Modoo ETF</p><strong>모두의 ETF</strong>
          </div></div>
          <div className="hero-copy compact hero-copy-upgraded">
            <h1>나에게 맞는 자산배분,<br />추천 포트폴리오로 확인하세요.</h1>
            <p className="hero-text">투자 예정 금액과 성향을 선택하면 자산배분 가이드와 국내주식 추천 포트폴리오를 바로 확인할 수 있습니다.</p>
            <div className="hero-cta-row">
              <button className="chip-button ghost" onClick={() => controlPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                추천 포트폴리오 보기
              </button>
            </div>
          </div>
        </div>
        <div className="hero-side"><div className="auth-landing-visual" aria-hidden="true">
          <div className="auth-visual-ring"><div className="auth-visual-center">
            <strong>TOP 10</strong><span>추천 포트폴리오</span>
          </div></div>
          <div className="auth-visual-stack">
            <div className="auth-visual-card"><span>추천 방식</span><strong>성향 · 시장상황 기반</strong><small>성장성 · 가치 · ROE 반영</small></div>
            <div className="auth-visual-card"><span>간편한 시작</span><strong>금액과 성향만 선택</strong><small>종목별 목표 비중과 주수 확인</small></div>
          </div>
        </div></div>
      </section>
      <section className="panel control-panel" ref={controlPanelRef}>
        <div className="section-head compact-head">
          <div><p className="section-kicker">Portfolio Guide</p><h2>추천 포트폴리오 설정</h2></div>
          <p className="section-note">투자 예정 금액과 성향에 따라 추천 배분이 달라집니다.</p>
        </div>
        <div className="control-card recommendation-amount-card">
          <label className="search-input">
            <span>투자 예정 금액 (원)</span>
            <input type="number" min="0" max={totalAssetMax} step="100000" value={totalAsset || ""}
              onChange={(event) => {
                const amount = Number(event.target.value);
                setTotalAsset(Number.isFinite(amount) ? clampAsset(amount) : 0);
              }} />
          </label>
          <div className="chip-grid">
            {[10_000_000, 30_000_000, 50_000_000, 100_000_000].map((amount) =>
              <button key={amount} className={totalAsset === amount ? "chip-button active-filter" : "chip-button"}
                onClick={() => setTotalAsset(amount)}>{formatCurrency(amount)}</button>
            )}
          </div>
        </div>
        <div className="control-grid refined">
          <div className="control-card">
            <h3>투자 성향</h3>
            <div className="profile-grid">
              {profileLabels.map((item) => (
                <button
                  key={item}
                  className={item === profile ? "profile-button active" : "profile-button"}
                  onClick={() => setProfile(item)}
                >
                  {item}
                </button>
              ))}
            </div>
            <p className="weight-caption">
              점수 비중 기준 성장 {Math.round(activeWeights.growth * 100)} / 가치 {Math.round(activeWeights.value * 100)} / ROE {Math.round(activeWeights.roe * 100)}
            </p>
          </div>
        </div>

        <div className="control-card asset-allocation-card">
          <div className="asset-allocation-head">
            <div>
              <h3>자산배분 가이드</h3>
              <p>
                총자산을 먼저 상위 자산군으로 나누고, 주식과 현금은 환율 기준으로 국내·해외와 원화·달러 비중을
                나눠 계산합니다.
              </p>
            </div>
          </div>
          <div className="asset-allocation-visual">
            <article className="asset-allocation-donut-card">
              <div className="donut-wrap">
                <div className="donut-ring large" style={buildDonutStyle(allocationDonutSegments)}>
                  <div className="donut-center">
                    <strong>{formatCurrency(allocationBaseAmount)}</strong>
                    <span>투자 예정 금액</span>
                  </div>
                </div>
              </div>
              <div className="donut-legend">
                {allocationSummaryRows.map((item, index) => (
                  <div className="legend-row" key={item.key}>
                    <span className="legend-dot" style={{ backgroundColor: allocationDonutSegments[index]?.color ?? "#3182f6" }} />
                    <strong>{item.label}</strong>
                    <span>{item.pct}% · {formatCurrency(item.amount)}</span>
                  </div>
                ))}
              </div>
            </article>
            <div className="asset-allocation-detail-panel">
              <div className="asset-split-grid">
                {allocationDetailRows.map((item) => (
                  <article className={`allocation-detail-card ${item.direction}`} key={item.key}>
                    <div>
                      <span>{item.label}</span>
                      <strong>{item.pct.toFixed(2)}%</strong>
                    </div>
                    <small>{item.note}</small>
                    <em>{formatCurrency(item.amount)}</em>
                  </article>
                ))}
              </div>
              <div className="exchange-rate-panel">
                <div className="exchange-rate-legend">
                  <div className="exchange-rate-visual">
                    <div className="exchange-rate-legend-head">
                      <div className="exchange-rate-legend-title">
                        <strong>원화/달러 분배 기준</strong>
                      </div>
                      <small>현재 환율 위치에 따라 국내·해외, 원화·달러 비중을 나눕니다.</small>
                      <div className="exchange-rate-updated inline">
                      <span>하나은행 환율 업데이트</span>
                        <strong>{formatDateTimeLabel(exchangeRateUpdatedAt)}</strong>
                      </div>
                    </div>
                    <div className="exchange-rate-scale">
                      <div className="exchange-rate-track">
                        <div className="exchange-rate-marker" style={{ left: `${exchangeRatePosition * 100}%` }}>
                          <span>{formatNumber(exchangeRate)}원</span>
                        </div>
                      </div>
                      <div className="exchange-rate-axis">
                        <strong>1,200원</strong>
                        <strong>1,350원</strong>
                        <strong>1,500원</strong>
                      </div>
                    </div>
                    <div className="exchange-rate-scenario-grid">
                      <article className="exchange-rate-scenario">
                        <strong>달러 약세 구간</strong>
                        <span>1,200원 이하</span>
                        <small>주식: 해외 70 / 국내 30</small>
                        <small>현금: 달러 70 / 원화 30</small>
                      </article>
                      <article className="exchange-rate-scenario">
                        <strong>중립 구간</strong>
                        <span>1,350원</span>
                        <small>주식: 해외 50 / 국내 50</small>
                        <small>현금: 달러 50 / 원화 50</small>
                      </article>
                      <article className="exchange-rate-scenario">
                        <strong>달러 강세 구간</strong>
                        <span>1,500원 이상</span>
                        <small>주식: 해외 30 / 국내 70</small>
                        <small>현금: 달러 30 / 원화 70</small>
                      </article>
                    </div>
                    <small className="exchange-rate-footnote">1,200~1,500원에서 달러·해외 비중은 70%에서 30%로, 원화·국내 비중은 30%에서 70%로 선형 조정됩니다. 구간 밖에서는 양 끝 비율을 유지합니다.</small>
                  </div>
                </div>
              </div>
            </div>
          </div>

        </div>
      </section>
      <section className="panel portfolio-panel">
        <div className="section-head compact-head">
          <div>
            <p className="section-kicker">Target Portfolio</p>
            <h2>국내주식 추천 포트폴리오</h2>
          </div>
          <p className="section-note">현재 설정된 종목 카테고리, 투자 성향, 자산배분 비율, 환율 기준으로 산출한 국내주식 추천 포트폴리오입니다.</p>
        </div>

        <div className="asset-budget-strip single-budget-strip">
          <div className="summary-chip compact metric-positive">
            <span>투자 예정 금액 {formatCurrency(allocationBaseAmount)} 중 국내주식 배정</span>
            <strong>{formatCurrency(domesticStockBudget)}</strong>
          </div>
        </div>
        <p className="domestic-allocation-note">아래부터는 국내주식 배분 기준으로 산출한 추천 포트폴리오입니다.</p>
        <div className="section-meta-inline">
          <span>국내주식 가격 기준 {formatDateTimeLabel(domesticPriceUpdatedAt)}</span>
          <span>실적전망치 기준 업데이트 {formatDateTimeLabel(domesticForecastUpdatedAt)}</span>
          <span>해외 자산 가격 업데이트 {formatDateTimeLabel(externalPriceUpdatedAt)}</span>
          {domesticPriceFallbackNotice ? <span>{domesticPriceFallbackNotice}</span> : null}
        </div>

        <div className="control-card wide-card section-divider-top">
          <h3>국내주식 종목 카테고리</h3>
          <div className="chip-grid">
            {orderedPresetNames.map((presetName) => (
              <button
                key={presetName}
                className={presetName === activePresetName ? "chip-button active-filter" : "chip-button"}
                onClick={() => applyPreset(presetName)}
              >
                {presetName}
              </button>
            ))}
            <button className="chip-button ghost" onClick={() => setSelectedCodes([])}>
              전체 해제
            </button>
          </div>
        </div>

        <div className="selection-toolbar spaced-toolbar">
          <label className="search-input">
            <span>종목 검색</span>
            <input
              type="text"
              placeholder="종목명 또는 코드"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
            />
          </label>
          <button
            className={selectedOnly ? "chip-button active-filter" : "chip-button ghost"}
            onClick={() => setSelectedOnly((current) => !current)}
          >
            {selectedOnly ? "전체 보기" : "선택 종목만 보기"}
          </button>
          <div className="selection-summary">
            <strong>{formatNumber(selectedCodes.length)}</strong>
            <span>개 선택됨</span>
          </div>
        </div>

        {selectedChipCollapsed ? (
          <div className="collapsed-selection-note">
            {activePresetName} 선택 중입니다. 전체 시장 선택일 때는 긴 종목 리스트를 상단에 따로 띄우지 않습니다.
          </div>
        ) : selectedStocks.length > 0 ? (
          <div className="selected-strip refined-strip">
            {selectedStocks.map((stock) => (
              <button
                key={stock["종목코드"]}
                className="selected-pill"
                onClick={() => toggleCode(stock["종목코드"])}
              >
                {stock["종목명"]}
                <span>x</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="empty-strip">선택된 종목이 없습니다. 위 프리셋이나 검색으로 추가해 주세요.</div>
        )}

        <div className="picker-meta">
          <span>{formatNumber(filteredStocks.length)}개 검색됨</span>
          {hiddenPickerCount > 0 ? <span>화면에는 상위 {formatNumber(visiblePickerLimit)}개만 표시</span> : null}
        </div>

        <div className="stock-picker soft-picker">
          {visiblePickerStocks.map((stock) => {
            const active = selectedCodes.includes(stock["종목코드"]);
            return (
              <button
                key={stock["종목코드"]}
                className={active ? "stock-chip active" : "stock-chip"}
                onClick={() => toggleCode(stock["종목코드"])}
              >
                <span>{stock["종목명"]}</span>
                <small>
                  {stock["시장"]} · {stock["시장시총순위"] ? `${stock["시장시총순위"]}위` : "순위 없음"}
                  {scoredCodes.has(stock["종목코드"]) ? " · 분석 가능" : " · 분석 데이터 부족"}
                </small>
              </button>
            );
          })}
        </div>

        <p className="section-note" role="status">
          분석 가능 {presetCoverage.scored} / 선택 {presetCoverage.selected}종목 · 국내주식 배정 후 남은 금액 {formatCurrency(allocation.remaining)}
        </p>
        {visiblePortfolio.length === 0 ? <div className="empty-strip" role="status">
          {selectedCodes.length === 0 ? "종목을 선택하면 추천 포트폴리오가 표시됩니다." : "선택 종목의 최신 가격과 분석 데이터가 부족합니다. 다른 종목을 선택해 주세요."}
        </div> : null}
        <div className="portfolio-layout recommendation-results-block section-divider-top">
          <article className="portfolio-pie-card" ref={portfolioPieRef}>
            <div className="donut-wrap">
                <div className="donut-ring large" style={buildDonutStyle(portfolioChartSegments)}>
                <div className="donut-center">
                  <strong>TOP {visiblePortfolio.length}</strong>
                  <span>{formatCurrency(domesticStockBudget)}</span>
                </div>
              </div>
            </div>
            <div className="donut-legend">
              {visiblePortfolio.map((item, index) => (
                <div className="legend-row" key={item.code}>
                  <span
                    className="legend-dot"
                    style={{ backgroundColor: portfolioChartSegments[index]?.color ?? "#3182f6" }}
                  />
                  <strong>{item.name}</strong>
                  <span>{item.weightPct.toFixed(2)}%</span>
                </div>
              ))}
            </div>
          </article>

          <div className="portfolio-list" style={portfolioListHeight ? { height: portfolioListHeight } : undefined}>
            <p className="section-note">E는 전망치입니다. 가치 점수는 {data.valuationMeta?.forecastYear ?? "동일 연도"}년 전망 EPS 기준 순이익 PER만 사용합니다. 주당 영업이익은 현재 발행주식수(보통주＋우선주) 기준이며, 주당 당기순이익은 FnGuide EPS입니다. 배당성향은 전년도 연간 값이며 미제공 값은 —로 표시합니다.</p>
            {visiblePortfolio.map((item) => {
              const targetShares = item.targetShares;
              const avgGrowth = ((item.operatingGrowth + item.netGrowth) / 2) * 100;
              return (
                <article key={item.code} className="portfolio-row-card slim">
                  <div className="portfolio-row-head">
                    <div>
                      <div className="portfolio-title-line">
                        <strong>{item.name}</strong>
                        <div className="portfolio-head-factors">
                          <span className="factor-chip growth-chip">
                            <em>성장률</em>
                            <strong>{formatScore(avgGrowth)}%</strong>
                          </span>
                          <span className="factor-chip value-chip">
                            <em title="최신 KRX 주가 ÷ FnGuide 전망 EPS(지배주주 순이익 기준). EPS가 0 이하이면 표시하지 않습니다.">순이익 PER {item.epsYear ? `(${item.epsYear}E)` : ""}</em>
                            <strong>{item.netPer != null ? `${item.netPer.toFixed(2)}배` : "—"}</strong>
                          </span>
                          <span className="factor-chip roe-chip">
                            <em>ROE</em>
                            <strong>{item.roe ? `${item.roe.toFixed(1)}%` : "-"}</strong>
                          </span>
                          <span className="factor-chip neutral-chip">
                            <em>총 점수</em>
                            <strong>{formatScore(item.score100)}</strong>
                          </span>
                        </div>
                      </div>
                      <p>{item.style}</p>
                    </div>
                  </div>
                  <div className="portfolio-row-metrics financial-card-metrics">
                    <div>
                      <span title={`전망 영업이익 ÷ 현재 발행주식수(보통주＋우선주). ${item.issuedShares != null ? `${formatNumber(item.issuedShares)}주 · 조회 ${formatDateTimeLabel(item.sharesCheckedAt)}` : "발행주식수 미확인"}`}>주당 영업이익 {item.operatingYear ? `(${item.operatingYear}E)` : ""} · 현재 주식수 기준</span>
                      <strong>{item.operatingPerShare != null && Number.isFinite(item.operatingPerShare) ? formatCurrency(item.operatingPerShare) : "—"}</strong>
                    </div>
                    <div>
                      <span title="FnGuide가 제공하는 전망 EPS. 지배주주 당기순이익 ÷ 수정평균발행주식수.">주당 당기순이익 {item.epsYear ? `(${item.epsYear}E)` : ""}</span>
                      <strong>{item.eps != null && Number.isFinite(item.eps) ? formatCurrency(item.eps) : "—"}</strong>
                    </div>
                    <div>
                      <span title="FnGuide 투자지표의 전년도 연간 배당성향. 배당수익률과 다릅니다.">배당성향 {item.dividendYear ? `(${item.dividendYear} 확정)` : "(전년도)"}</span>
                      <strong>{item.dividendPayout != null && Number.isFinite(item.dividendPayout) ? `${item.dividendPayout.toFixed(2)}%` : "—"}</strong>
                    </div>
                  </div>
                  <div className="portfolio-row-metrics compact">
                    <div>
                      <span>비중</span>
                      <strong>{item.weightPct.toFixed(2)}%</strong>
                    </div>
                    <div>
                      <span title={formatDateTimeLabel(item.priceAsOf)}>현재 주가 (KRX)</span>
                      <strong>{item.currentPrice > 0 ? formatCurrency(item.currentPrice) : "-"}</strong>
                    </div>
                    <div>
                      <span>목표 금액</span>
                      <strong>{formatCurrency(item.targetAmount)}</strong>
                    </div>
                    <div>
                      <span>목표 주수</span>
                      <strong>{targetShares > 0 ? `${formatNumber(targetShares)}주` : "-"}</strong>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>

        <div className="portfolio-insights section-divider-top">
          <article className="insight-card factor-map-card" ref={factorMapRef}>
            <div className="insight-head">
              <h3>종목 성향 한눈에 보기</h3>
              <p>성장 점수와 가치 점수를 기준으로 종목 성향을 나누고, ROE는 최종 점수에 반영합니다.</p>
            </div>
            {selectedChipCollapsed ? (
              <div className="collapsed-selection-note">
                전체 시장 선택 상태에서는 종목 수가 너무 많아 맵을 숨깁니다. 개별 종목이나 Top 프리셋에서 확인해 주세요.
              </div>
            ) : (
              <div className="quadrant-scroll">
                <div className="quadrant-grid compact-quadrants">
                  <article className="quadrant-card">
                    <h3>성장·저평가 동시 충족</h3>
                    <div className="quadrant-chips">
                      {factorQuadrants.highHigh.map((item) => (
                        <span key={item["종목코드"]}>{item["종목명"]}</span>
                      ))}
                    </div>
                  </article>
                  <article className="quadrant-card">
                    <h3>성장형</h3>
                    <div className="quadrant-chips">
                      {factorQuadrants.growth.map((item) => (
                        <span key={item["종목코드"]}>{item["종목명"]}</span>
                      ))}
                    </div>
                  </article>
                  <article className="quadrant-card">
                    <h3>가치형</h3>
                    <div className="quadrant-chips">
                      {factorQuadrants.value.map((item) => (
                        <span key={item["종목코드"]}>{item["종목명"]}</span>
                      ))}
                    </div>
                  </article>
                  <article className="quadrant-card">
                    <h3>균형 관찰형</h3>
                    <div className="quadrant-chips">
                      {factorQuadrants.neutral.map((item) => (
                        <span key={item["종목코드"]}>{item["종목명"]}</span>
                      ))}
                    </div>
                  </article>
                </div>
              </div>
            )}
          </article>

          <article
            className="insight-card scroll-panel"
            style={
              factorPanelHeight
                ? { height: factorPanelHeight, maxHeight: factorPanelHeight, minHeight: factorPanelHeight }
                : undefined
            }
          >
            <div className="insight-head">
              <h3>종목 점수 비교표</h3>
              <p>선택한 종목의 성장, 가치(PER), ROE 점수를 같은 높이 안에서 비교합니다.</p>
            </div>
            {selectedChipCollapsed ? (
              <div className="collapsed-selection-note">전체 시장 선택 상태에서는 히트맵을 숨깁니다.</div>
            ) : (
              <div className="mini-heatmap">
                {selectedFactorRows.map((item) => (
                  <div className="heatmap-row" key={item["종목코드"]}>
                    <strong>{item["종목명"]}</strong>
                    <div className="heat-cells">
                      <span
                        className="heat-cell growth"
                        style={{ opacity: item["성장점수"] >= 0.6 ? 0.96 : 0.38 }}
                      >
                        성장 {formatScore(item["성장점수"] * 100)}
                      </span>
                      <span
                        className="heat-cell value"
                        style={{ opacity: item["저평가점수"] >= 0.6 ? 0.96 : 0.38 }}
                      >
                        가치 {formatScore(item["저평가점수"] * 100)}
                      </span>
                      <span
                        className="heat-cell roe"
                        style={{ opacity: Number(item["ROE점수"] ?? 0) >= 0.6 ? 0.96 : 0.38 }}
                      >
                        ROE {formatScore(Number(item["ROE점수"] ?? 0) * 100)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </article>
        </div>
      </section>
      <section className="panel">
        <div className="section-head compact-head">
          <div>
            <p className="section-kicker">Excluded</p>
            <h2>선택한 종목의 분석·추천 제외 사유 ({selectedExclusions.length})</h2>
          </div>
        </div>
        <p className="section-note">기업의 좋고 나쁨이 아니라 현재 데이터와 평가 기준에 따른 제외입니다. 점수 제외와 가격 미갱신을 구분합니다.</p>
        {selectedExclusions.length > 0 ? <ul className="excluded-group-list">
          {selectedExclusions.map(item => <li key={item.code}><strong>{item.name}</strong> — {item.reason}</li>)}
        </ul> : <p>{selectedCodes.length === 0 ? "선택한 종목이 없습니다." : "선택한 종목 중 분석·추천에서 제외된 종목이 없습니다."}</p>}
        <details className="excluded-group">
          <summary>전체 시장 제외 현황 ({marketExclusions.length}종목) — 펼쳐 보기</summary>
        <div className="excluded-group-list">
          {groupedExcluded.length > 0 ? (
            groupedExcluded.map((group) => (
              <div className="excluded-group" key={group.reason}>
                <strong>{group.reason}</strong>
                <div className="excluded-list compact-excluded">
                  {group.names.map((name) => (
                    <span key={`${group.reason}-${name}`}>{name}</span>
                  ))}
                </div>
              </div>
            ))
          ) : (
            <p>제외된 종목이 없습니다.</p>
          )}
        </div>
        </details>
      </section>
    </main>
  );
}
