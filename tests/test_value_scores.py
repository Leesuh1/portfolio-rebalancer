import copy
import unittest
import pandas as pd
import portfolio_dashboard as d


class ValueScoreTests(unittest.TestCase):
    def test_only_same_year_positive_eps_drives_value(self):
        frame = pd.DataFrame({"현재가": [100] * 5, "전망EPS": [20, 10, 0, -1, 100],
                              "EPS_기준연도": [2028, 2028, 2028, 2028, 2027],
                              "영업이익_PER": [999, 1, 1, 1, 1]})
        out = d.apply_per_value_scores(frame, 2028)
        self.assertEqual(out["순이익_PER"].iloc[:2].tolist(), [5, 10])
        self.assertGreater(out["저평가점수"][0], out["저평가점수"][1])
        self.assertTrue(out["저평가점수"].iloc[2:].isna().all())
        self.assertTrue(all(out["가치평가제외사유"].iloc[2:]))

    def test_price_refresh_reranks_value_without_changing_growth_or_roe(self):
        year = d.now_kst().year + 2
        rows = [{"종목코드": code, "종목명": code, "현재가": price, "전망EPS": 10,
                 "EPS_기준연도": year, "성장점수": .6, "ROE점수": .7, "ROE": 12}
                for code, price in [("A", 100), ("B", 200)]]
        payload = {"allRankings": rows, "profile": "균형형", "domesticDataMeta": {"forecastUpdatedAt": "unchanged"}}
        first = d.refresh_snapshot_value_scores(copy.deepcopy(payload))
        payload["allRankings"][0]["현재가"] = 300
        second = d.refresh_snapshot_value_scores(payload)
        self.assertEqual(first["allRankings"][0]["종목코드"], "A")
        self.assertEqual(second["allRankings"][0]["종목코드"], "B")
        self.assertTrue(all(r["성장점수"] == .6 and r["ROE점수"] == .7 for r in second["allRankings"]))
        self.assertEqual(second["domesticDataMeta"]["forecastUpdatedAt"], "unchanged")

    def test_all_missing_eps_produces_no_recommendations(self):
        payload = {"allRankings": [{"종목코드": "A", "종목명": "A", "현재가": 100,
                    "전망EPS": None, "EPS_기준연도": 2028, "성장점수": .5, "ROE점수": .5, "ROE": 10}]}
        result = d.refresh_snapshot_value_scores(payload)
        self.assertEqual(result["topPortfolio"], [])
        self.assertIsNone(result["allRankings"][0]["저평가점수"])
