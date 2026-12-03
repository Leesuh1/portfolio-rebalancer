import unittest
import portfolio_dashboard as d


def financials(eps=20, controlling=100, operating=150):
    return {"header": [{"YYMM": "2028/12", "CD": "V"}, {"YYMM": "2028/09", "CD": "Q"}],
            "data": [{"NAME": name, "V": value, "Q": 999} for name, value in
                     [("EPS", eps), ("당기순이익(지배)", controlling), ("영업이익", operating)]]}


class CardFinancialTests(unittest.TestCase):
    def test_per_share_units_and_prior_year_dividend(self):
        div = {"header": [{"NM": "2025/12", "CD": "V"}, {"NM": "2026/12", "CD": "Q"}],
               "data": [{"NM": "배당성향", "V": "0", "Q": "99"}]}
        result = d.parse_card_financial_metrics(financials(), div, 2028, 2028, 2025, {"총발행주식수": 500_000_000})
        self.assertEqual(result["전망주당영업이익"], 30)
        self.assertEqual(result["전망EPS"], 20)
        self.assertEqual(result["전년도배당성향"], 0)
        self.assertEqual(result["배당성향_기준연도"], 2025)

    def test_does_not_substitute_another_year_or_quarter(self):
        result = d.parse_card_financial_metrics(financials(), None, 2027, 2027, 2025)
        self.assertIsNone(result["전망EPS"])
        self.assertIsNone(result["전망주당영업이익"])
        self.assertIsNone(result["전년도배당성향"])
        quarterly = {"header": [{"YYMM": "2028/09", "CD": "Q"}], "data": [{"NAME": "EPS", "Q": 999}]}
        self.assertIsNone(d.annual_metric(quarterly, "EPS", 2028))

    def test_invalid_denominator_and_missing_values(self):
        for shares in [0, -1, None, float("nan")]:
            result = d.parse_card_financial_metrics(financials(), None, 2028, 2028, 2025, {"총발행주식수": shares})
            self.assertIsNone(result["전망주당영업이익"])
        self.assertEqual(d.parse_card_financial_metrics(financials(-20, -100, -150), None,
                                                      2028, 2028, 2025, {"총발행주식수": 500_000_000})["전망주당영업이익"], -30)
        # No EPS is needed to calculate operating income per issued share.
        self.assertEqual(d.parse_card_financial_metrics(financials(None, None), None,
                            2028, 2028, 2025, {"총발행주식수": 500_000_000})["전망주당영업이익"], 30)

    def test_direct_common_and_preferred_share_counts(self):
        for text, expected in [("1,000 / 200", 1200), ("1,000 / 0", 1000), ("1,000 / -", None), ("0 / 0", None)]:
            html = d.BeautifulSoup(f'<table><tr><th>발행주식수 (보통주/우선주)</th><td>{text}</td></tr></table>', 'html.parser')
            self.assertEqual(d.parse_issued_shares(html)["총발행주식수"], expected)
