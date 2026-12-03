import copy
import unittest
from unittest.mock import patch

import portfolio_dashboard as dashboard


def item(code="005930", price="100", change="10", direction="2"):
    return {
        "itemCode": code,
        "closePrice": price,
        "compareToPreviousClosePrice": change,
        "compareToPreviousPrice": {"code": direction},
        "localTradedAt": "2026-12-03T15:30:00+09:00",
        "overMarketPriceInfo": {"overPrice": "999"},
    }


class DomesticQuoteTests(unittest.TestCase):
    def test_direction_and_previous_close(self):
        for direction, previous, change_pct in [("1", 90, 11.11), ("2", 90, 11.11), ("4", 110, -9.09), ("5", 110, -9.09)]:
            with self.subTest(direction=direction):
                quote = dashboard.parse_naver_quote(item(direction=direction))
                self.assertEqual(quote["현재가"], 100)
                self.assertEqual(quote["전일종가"], previous)
                self.assertEqual(quote["전일종가대비등락률"], change_pct)
        flat = dashboard.parse_naver_quote(item(change="0", direction="3"))
        self.assertEqual(flat["전일종가대비등락률"], 0)

    def test_invalid_quotes_and_missing_time_are_not_success(self):
        for invalid in [item(price="N/A"), item(price="0"), item(direction="?"), item(price="90", change="100")]:
            self.assertIsNone(dashboard.parse_naver_quote(invalid))
        invalid = item()
        invalid.pop("localTradedAt")
        self.assertIsNone(dashboard.parse_naver_quote(invalid))

    def test_raw_numbers_and_alphanumeric_tickers(self):
        response = unittest.mock.Mock()
        raw = item(code="0009K0", price="1,000")
        raw["closePriceRaw"] = "1000"
        response.json.return_value = {"datas": [raw, item(code="999999")]}
        with patch.object(dashboard, "request_with_retry", return_value=response):
            quotes = dashboard.fetch_naver_quotes(["A0009K0"])
        self.assertEqual(list(quotes), ["A0009K0"])
        self.assertEqual(quotes["A0009K0"]["현재가"], 1000)

    def test_variable_fractional_seconds(self):
        for fraction in ["1", "12", "123", "1234", "12345", "123456"]:
            raw = item()
            raw["localTradedAt"] = f"2026-12-03T15:30:00.{fraction}+09:00"
            quote = dashboard.parse_naver_quote(raw)
            self.assertIsNotNone(quote)
            self.assertTrue(quote["priceAsOf"].endswith("+09:00"))

    def test_partial_failure_preserves_values_and_flags_them(self):
        payload = {
            "allRankings": [{"종목코드": "A005930", "현재가": 90, "종합점수_100": 80}],
            "stockUniverse": [
                {"종목코드": "A005930", "현재가": 90},
                {"종목코드": "A000660", "현재가": 200, "전일종가": 190, "전일종가대비등락률": 5.26,
                 "priceAsOf": "2026-12-02T15:30:00+09:00"},
            ],
            "domesticDataMeta": {"forecastUpdatedAt": "forecast unchanged"},
        }
        original = copy.deepcopy(payload)
        with patch.object(dashboard, "fetch_naver_quotes", return_value={"A005930": dashboard.parse_naver_quote(item())}):
            updated, fallback_count = dashboard.apply_snapshot_domestic_price_update(payload, "2026-12-03T17:00:00+09:00")
        self.assertEqual(payload, original)
        self.assertEqual(fallback_count, 1)
        self.assertEqual(updated["allRankings"][0]["현재가"], 100)
        self.assertEqual(updated["allRankings"][0]["종합점수_100"], 80)
        fallback = updated["stockUniverse"][1]
        self.assertEqual(fallback["현재가"], 200)
        self.assertTrue(fallback["priceFallback"])
        self.assertEqual(fallback["priceAsOf"], "2026-12-02T15:30:00+09:00")
        meta = updated["domesticDataMeta"]
        self.assertEqual(meta["priceUpdatedAt"], "2026-12-03T15:30:00+09:00")
        self.assertEqual(meta["priceCheckedAt"], "2026-12-03T17:00:00+09:00")
        self.assertEqual(meta["forecastUpdatedAt"], "forecast unchanged")
        self.assertEqual(meta["priceSuccessCount"], 1)

    def test_total_failure_does_not_write_or_advance_timestamp(self):
        payload = {"stockUniverse": [{"종목코드": "A005930", "현재가": 90}], "domesticDataMeta": {"priceUpdatedAt": "old"}}
        original = copy.deepcopy(payload)
        with patch.object(dashboard, "fetch_naver_quotes", return_value={}), patch.object(dashboard, "write_snapshot_payload") as writer:
            with self.assertRaisesRegex(RuntimeError, "모두 실패"):
                dashboard.apply_snapshot_domestic_price_update(payload, "new")
            writer.assert_not_called()
        self.assertEqual(payload, original)

    def test_bounded_batches(self):
        codes = [f"A{index:06}" for index in range(45)]
        def fake_batch(batch):
            self.assertLessEqual(len(batch), 20)
            return {code: dashboard.parse_naver_quote(item(code=code[1:])) for code in batch}
        with patch.object(dashboard, "fetch_naver_quotes", side_effect=fake_batch) as fetch:
            quotes, fallback = dashboard.fetch_snapshot_domestic_quotes(codes, {})
        self.assertEqual(fetch.call_count, 3)
        self.assertEqual(len(quotes), 45)
        self.assertEqual(fallback, 0)


if __name__ == "__main__":
    unittest.main()
