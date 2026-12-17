"""Unit tests for the SFT dataset converter and student scorer."""
from __future__ import annotations

import json
import pathlib
import sys
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from build_dataset import (
    build_datasets,
    format_user_message,
    js_num,
    normalize_target,
    redact_pii,
    validate_teacher_label,
)
from eval_student import make_naive_baseline, parse_student_json, score_predictions


class BuildDatasetTests(unittest.TestCase):
    def test_js_num_matches_javascript_formatting(self) -> None:
        self.assertEqual(js_num(None), "null")
        self.assertEqual(js_num(1300.0), "1300")
        self.assertEqual(js_num(447.5), "447.5")
        self.assertEqual(js_num(0), "0")

    def test_user_message_drops_implausible_field(self) -> None:
        msg = format_user_message(
            {
                "title": "Kawalerka",
                "price": 2000,
                "czynsz_field": 2000.0,
                "description": "Opis",
            }
        )
        self.assertIn("PRICE: 2000 zł\n", msg)
        self.assertIn("FIELD czynsz (dodatkowo): null\n", msg)

    def test_user_message_formats_valid_field_as_int(self) -> None:
        msg = format_user_message(
            {
                "title": "Kawalerka",
                "price": 2000,
                "czynsz_field": 550.0,
                "description": "Opis",
            }
        )
        self.assertIn("FIELD czynsz (dodatkowo): 550\n", msg)

    def test_redact_pii_keeps_prices_intact(self) -> None:
        text = "Czynsz 2 500 zł + 650 zł, tel. +48 601 234 567 lub 500-111-222, mail jan@example.pl"
        out = redact_pii(text)
        self.assertIn("2 500 zł + 650 zł", out)
        self.assertNotIn("601 234 567", out)
        self.assertNotIn("500-111-222", out)
        self.assertNotIn("jan@example.pl", out)

    def test_normalize_target_keeps_unsummed_extras_and_deposit(self) -> None:
        t = normalize_target(
            {
                "rent": 2800,
                "admin_status": "stated",
                "admin": 650,
                "extras": [{"label": "parking", "pln": 200}, {"label": "internet", "pln": 80}],
                "metered": True,
                "deposit": 3500,
            }
        )
        self.assertEqual(
            t,
            {
                "rent": 2800,
                "admin_status": "stated",
                "admin": 650,
                "extras": [200, 80],
                "metered": True,
                "deposit": 3500,
            },
        )

    def test_validate_catches_ungrounded_amount(self) -> None:
        listing = {"title": "Flat", "price": 2500, "czynsz_field": None, "description": "Najem 2500 zł, brak czynszu."}
        good = {"rent": 2500, "admin_status": "none", "admin": 0, "extras": [], "metered": False, "deposit": None, "quotes": ["Najem 2500 zł"]}
        bad = {**good, "admin_status": "stated", "admin": 900}
        self.assertEqual(validate_teacher_label(listing, good), [])
        self.assertTrue(any("900 not in text" in e for e in validate_teacher_label(listing, bad)))

    def test_build_datasets_drops_leaks_and_ambiguous(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            listings_dir = root / "listings"
            train_dir = root / "train"
            out_dir = root / "sft"
            listings_dir.mkdir()
            train_dir.mkdir()

            # One raw listing for test set
            (listings_dir / "krakow.jsonl").write_text(
                json.dumps(
                    {
                        "id": 1,
                        "title": "Test flat",
                        "price": {"regularPrice": {"value": 2500}},
                        "params": [{"key": "rent", "normalizedValue": "500"}],
                        "description": "Najem 2500 zł + czynsz 500 zł.",
                    }
                )
                + "\n",
                encoding="utf-8",
            )
            test_labels = {
                "1": {
                    "rent": 2500,
                    "admin_status": "stated",
                    "admin": 500,
                    "extras": [],
                    "metered": False,
                    "deposit": None,
                    "ambiguous": False,
                }
            }
            tl_path = root / "testset_labels.json"
            tl_path.write_text(json.dumps(test_labels), encoding="utf-8")

            # Batch with: 1 valid row, 1 test-text leak, 1 ambiguous row
            in_batch = [
                {"id": "2", "city": "krakow", "title": "Good", "price": 3000, "czynsz_field": 600.0, "description": "Najem 3000 zł, czynsz 600 zł, prąd wg zużycia."},
                {"id": "3", "city": "krakow", "title": "Leak", "price": 2500, "czynsz_field": 500.0, "description": "Najem 2500 zł + czynsz 500 zł."},
                {"id": "4", "city": "krakow", "title": "Amb", "price": 2000, "czynsz_field": None, "description": "Cena 2000 lub 2500 zł."},
            ]
            (train_dir / "in_000.json").write_text(json.dumps(in_batch), encoding="utf-8")
            labels = {
                "2": {"rent": 3000, "admin_status": "stated", "admin": 600, "extras": [], "metered": True, "deposit": None, "ambiguous": False, "quotes": ["Najem 3000 zł"]},
                "3": {"rent": 2500, "admin_status": "stated", "admin": 500, "extras": [], "metered": False, "deposit": None, "ambiguous": False, "quotes": ["Najem 2500 zł"]},
                "4": {"rent": 2000, "admin_status": "unknown", "admin": 0, "extras": [], "metered": False, "deposit": None, "ambiguous": True, "quotes": []},
            }
            (train_dir / "deepseek_000.json").write_text(json.dumps(labels), encoding="utf-8")

            summary = build_datasets(
                train_dir=train_dir,
                listings_dir=listings_dir,
                testset_labels_path=tl_path,
                out_dir=out_dir,
                val_ratio=0.0,
            )
            self.assertEqual(summary["train"], 1)
            self.assertEqual(summary["test"], 1)
            self.assertEqual(summary["dropped"]["dropped_test_leak"], 1)
            self.assertEqual(summary["dropped"]["dropped_ambiguous"], 1)


class EvalStudentTests(unittest.TestCase):
    def test_parse_handles_think_tags_and_fences(self) -> None:
        raw = '<think>hmm</think>\n```json\n{"rent":2100,"admin_status":"stated","admin":450,"extras":[50,100],"metered":true,"deposit":null}\n```'
        parsed = parse_student_json(raw)
        self.assertEqual(
            parsed,
            {"rent": 2100, "admin_status": "stated", "admin": 450, "extras": [50, 100], "metered": True, "deposit": None},
        )

    def test_score_predictions_and_baseline(self) -> None:
        rows = [
            {
                "id": "10",
                "city": "warszawa",
                "messages": [
                    {"role": "system", "content": "sys"},
                    {"role": "user", "content": "TITLE: T\nPRICE: 3000 zł\nFIELD czynsz (dodatkowo): 500\nDESCRIPTION:\nNajem 3000 + czynsz 500."},
                    {"role": "assistant", "content": '{"rent":3000,"admin_status":"stated","admin":500,"extras":[],"metered":false,"deposit":null}'},
                ],
                "meta": {
                    "price": 3000,
                    "czynsz_field": 500,
                    "total": 3500,
                    "target": {"rent": 3000, "admin_status": "stated", "admin": 500, "extras": [], "metered": False, "deposit": None},
                },
            }
        ]
        base = make_naive_baseline(rows)
        rep = score_predictions(rows, base)
        self.assertEqual(rep["total_ok"], 1)
        self.assertEqual(rep["badge_ok"], 1)
        self.assertEqual(rep["grounded_pct"], 100.0)


if __name__ == "__main__":
    unittest.main()
