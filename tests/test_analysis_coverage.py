import unittest
from unittest.mock import patch
import pandas as pd
import portfolio_dashboard as dashboard


class AnalysisCoverageTests(unittest.TestCase):
    def test_all_selectable_presets_are_analyzed(self):
        presets = {"기본 관심 종목": ["A005930"], "코스피 전체": ["A005930", "A123456"],
                   "코스닥 전체": ["A654321"]}
        with patch.object(dashboard, "get_selection_presets", return_value=presets):
            self.assertEqual(dashboard.get_snapshot_batch_gicodes(), ["A005930", "A123456", "A654321"])

    def test_parallel_collection_keeps_success_and_failure_details(self):
        def check(code):
            if code == "missing":
                return pd.DataFrame(), [code], {code: "전망치 없음"}
            return pd.DataFrame([{"종목코드": code}]), [], {}
        with patch.object(dashboard, "_check_single_stock", side_effect=check):
            frame, excluded, reasons = dashboard.run_batch_check(["new", "missing", "new"])
        self.assertEqual(frame["종목코드"].tolist(), ["new"])
        self.assertEqual(excluded, ["missing"])
        self.assertEqual(reasons, {"missing": "전망치 없음"})

    def test_empty_selection_does_not_fetch_defaults(self):
        with patch.object(dashboard, "_check_single_stock") as check:
            frame, excluded, reasons = dashboard.run_batch_check([])
        check.assert_not_called()
        self.assertTrue(frame.empty)
        self.assertEqual(excluded, [])

    def test_request_and_parsing_failures_are_distinct(self):
        for error, label in [(ConnectionError('offline'), '수집 실패:'), (ValueError('missing table'), '파싱 실패:')]:
            with patch.object(dashboard, 'load_fnguide_html', side_effect=error):
                _, excluded, reasons = dashboard._check_single_stock('A123456')
            self.assertEqual(excluded, ['A123456'])
            self.assertTrue(reasons['A123456'].startswith(label))

    def test_parsed_missing_forecasts_are_data_shortage_not_error(self):
        frame = pd.DataFrame({'연도': [2025], 'ROE': [10]})
        with patch.object(dashboard, 'load_fnguide_html', return_value=None), \
             patch.object(dashboard, 'extract_fnguide_stock_name', return_value='Example'), \
             patch.object(dashboard, 'parse_yearly_financials', return_value=(frame, 2026)), \
             patch.object(dashboard, 'pick_forecast_value', return_value=(None, None)), \
             patch.object(dashboard, 'pick_roe_value', return_value=(10, 2025, 'test')):
            _, excluded, reasons = dashboard._check_single_stock('A123456')
        self.assertEqual(excluded, ['A123456'])
        self.assertEqual(reasons['A123456'], '데이터 부족: 영업이익·당기순이익 데이터 없음')
