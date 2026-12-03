import { promises as fs } from "fs";
import path from "path";

type PortfolioRow = {
  "종목코드": string;
  "종목명": string;
  "현재가"?: number;
  "종합점수": number;
  "비중(%)": number;
  "투자금액": number;
  "투자스타일": string;
  "ROE"?: number;
  "순현금점수"?: number;
};

type RankingRow = {
  "보통주발행주식수"?: number | null;
  "우선주발행주식수"?: number | null;
  "총발행주식수"?: number | null;
  "발행주식수조회시각"?: string | null;
  "가치평가제외사유"?: string | null;
  "전망EPS"?: number | null;
  "EPS_기준연도"?: number | null;
  "전망주당영업이익"?: number | null;
  "주당영업이익_기준연도"?: number | null;
  "전년도배당성향"?: number | null;
  "배당성향_기준연도"?: number | null;
  priceAsOf?: string | null;
  priceFallback?: boolean;
  priceSource?: string | null;
  "종목코드": string;
  "랭킹": number;
  "종목명": string;
  "현재가"?: number;
  "전일종가"?: number;
  "전일종가대비등락률"?: number;
  "종합점수_100": number;
  "성장점수": number;
  "저평가점수": number;
  "ROE점수"?: number;
  "순현금점수"?: number;
  "ROE"?: number;
  "영업이익_3Y성장률"?: number;
  "순이익_3Y성장률"?: number;
  "영업이익_PER"?: number;
  "순이익_PER"?: number;
  "투자스타일": string;
};

export type DashboardData = {
  valuationMeta?: { method: string; forecastYear: number; updatedAt: string };
  generatedAt: string;
  domesticDataMeta?: {
    priceUpdatedAt: string | null;
    forecastUpdatedAt: string | null;
    priceFallbackCount?: number | null;
    priceCheckedAt?: string | null;
    priceSuccessCount?: number;
    priceTotalCount?: number;
  };
  externalDataMeta?: {
    priceUpdatedAt: string | null;
  };
  exchangeRate: {
    value: number;
    asOf: string | null;
    updatedAt: string | null;
    changePct?: number;
    source: string;
    fallback: boolean;
  };
  extraAssetUniverse: Array<{
    code: string;
    name: string;
    market: string;
    category: "usd_cash" | "gold" | "crypto" | "us_stock";
    currentPrice: number;
    nativePrice: number;
    nativeCurrency: string;
    tradedAt: string | null;
    changePct?: number;
    quantityStep: number;
    quantityPrecision: number;
    unitLabel: string;
    priceInputMode?: "krw" | "usd";
  }>;
  profile: string;
  investAmount: number;
  selectedStockCount: number;
  selectedGicodes: string[];
  excludedStocks: string[];
  excludedDetails?: Array<{
    "종목코드"?: string | null;
    "종목명": string;
    "사유": string;
  }>;
  selectionPresets: Record<string, string[]>;
  summary: {
    rankedCount: number;
    excludedCount: number;
    topScore: number;
  };
  topPortfolio: PortfolioRow[];
  topRankings: RankingRow[];
  allRankings: RankingRow[];
  stockUniverse: Array<{
    "종목코드": string;
    "종목명": string;
    "시장"?: string;
    "시장시총순위"?: number;
    "통합시총순위"?: number;
    "시가총액"?: number;
    "현재가"?: number;
    "전일종가"?: number;
    "전일종가대비등락률"?: number;
  }>;
};

const fallbackData: DashboardData = {
  generatedAt: new Date().toISOString(),
  domesticDataMeta: {
    priceUpdatedAt: null,
    forecastUpdatedAt: null,
    priceFallbackCount: 0
  },
  externalDataMeta: {
    priceUpdatedAt: null
  },
  exchangeRate: {
    value: 1400,
    asOf: null,
    updatedAt: null,
    changePct: undefined,
    source: "네이버 증권 fallback",
    fallback: true
  },
  extraAssetUniverse: [],
  profile: "균형형",
  investAmount: 10_000_000,
  selectedStockCount: 0,
  selectedGicodes: [],
  excludedStocks: [],
  excludedDetails: [],
  selectionPresets: {},
  summary: {
    rankedCount: 0,
    excludedCount: 0,
    topScore: 0
  },
  topPortfolio: [],
  topRankings: [],
  allRankings: [],
  stockUniverse: []
};

const EXTERNAL_ASSET_REVALIDATE_SECONDS = 60 * 20;

function buildNaverExchangeDateLabel(rawLabel: string | null) {
  if (!rawLabel) {
    return null;
  }
  const isoMatch = rawLabel.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch?.[1]) {
    return isoMatch[1];
  }

  const trimmed = rawLabel.trim();
  const monthDayMatch = trimmed.match(/(\d{2})\.(\d{2})\./);
  if (monthDayMatch) {
    const now = new Date();
    return `${now.getFullYear()}-${monthDayMatch[1]}-${monthDayMatch[2]}`;
  }

  return trimmed;
}

function buildNaverExchangeDateTimeLabel(rawLabel: string | null) {
  if (!rawLabel) {
    return null;
  }
  const isoMatch = rawLabel.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
  if (isoMatch) {
    return `${isoMatch[1]} ${isoMatch[2]}`;
  }

  const trimmed = rawLabel.trim();
  const monthDayTimeMatch = trimmed.match(/(\d{2})\.(\d{2})\.\s+(\d{2}:\d{2})/);
  if (monthDayTimeMatch) {
    const now = new Date();
    return `${now.getFullYear()}-${monthDayTimeMatch[1]}-${monthDayTimeMatch[2]} ${monthDayTimeMatch[3]}`;
  }

  return trimmed;
}

function extractHanaExchangeUpdatedAt(html: string) {
  const visibleTimeMatch = html.match(/<time>(\d{2}\.\d{2}\.\s+\d{2}:\d{2})<\/time><span[^>]*>실시간<\/span>/);
  if (visibleTimeMatch?.[1]) {
    return buildNaverExchangeDateTimeLabel(visibleTimeMatch[1]);
  }

  const localTradedAtMatch = html.match(/"localTradedAt":"([^"]+)"/);
  if (localTradedAtMatch?.[1]) {
    return buildNaverExchangeDateTimeLabel(localTradedAtMatch[1]);
  }

  return null;
}

async function getUsdKrwExchangeRate() {
  const url = "https://m.stock.naver.com/marketindex/exchange/FX_USDKRW";
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(10000),
      next: { revalidate: EXTERNAL_ASSET_REVALIDATE_SECONDS }
    });

    if (!response.ok) {
      return fallbackData.exchangeRate;
    }

    const html = await response.text();
    const priceMatch = html.match(/"closePrice":"([\d,]+\.\d+)"/);
    if (!priceMatch?.[1]) {
      return fallbackData.exchangeRate;
    }
    const asOfMatch = html.match(/"localTradedAt":"([^"]+)"/);
    const hanaUpdatedAt = extractHanaExchangeUpdatedAt(html);
    const parsedValue = Number(priceMatch[1].replaceAll(",", ""));

    if (!Number.isFinite(parsedValue)) {
      return fallbackData.exchangeRate;
    }

    return {
      value: parsedValue,
      asOf: buildNaverExchangeDateLabel(asOfMatch?.[1] ?? null),
      updatedAt: hanaUpdatedAt,
      changePct:
        extractJsonValue(html, /"fluctuationsRatio":"?(-?[\d.]+)"?/, (value) => {
          const parsed = Number(value);
          return Number.isFinite(parsed) ? parsed : null;
        }) ?? undefined,
      source: "네이버 증권",
      fallback: false
    };
  } catch {
    return fallbackData.exchangeRate;
  }
}

function extractJsonValue<T>(html: string, pattern: RegExp, parser: (value: string) => T | null) {
  const match = html.match(pattern);
  if (!match?.[1]) {
    return null;
  }
  return parser(match[1]);
}


export async function getDashboardData(): Promise<DashboardData> {
  const filePath = path.join(process.cwd(), "public", "data", "dashboard_data.json");
  try {
    const parsed = JSON.parse(await fs.readFile(filePath, "utf-8")) as Partial<DashboardData>;
    const liveExchangeRate = await getUsdKrwExchangeRate();
    const exchangeRate = liveExchangeRate.fallback
      ? { ...(parsed.exchangeRate ?? fallbackData.exchangeRate), fallback: true }
      : liveExchangeRate;
    return { ...fallbackData, ...parsed, exchangeRate };
  } catch (error) {
    console.error("Dashboard snapshot could not be loaded", error);
    return fallbackData;
  }
}
