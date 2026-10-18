"""
測試 PaperGrade 紙本 token 的兩代格式（legacy 7 字元 / current 11 字元）。

這條契約是「印出來的紙 → 掃描器 → CSV → 成績系統」整條路徑的地基：
`scripts/papergrade_tokens.py`、`papergrade-demo/app.js`、
`papergrade-web/lib/domain/token.ts` 三份實作必須逐位元等價，
任何一份跑偏，已印好收回來的紙本就掃不進、登不了分。
"""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import papergrade_tokens as pt  # noqa: E402

# 已印好、已收回來的 LA-W05 紙本（print_order 1..5）。
# 這些值是契約本身：改了 mint 演算法，這 48 張紙就全部掃不進。
LEGACY_LA_W05 = ["9R9JDGW", "9FHGDH2", "96SEDJ6", "8W2CDKB", "8MAADMF"]

CURRENT_TOKENS = ["Q5X9CV2JRLW", "7K9M3QW2XAR"]


class TestLegacyMintIsStable:
    """legacy 由評量代碼雙射推導；已印好的紙本依賴它，值不可變。"""

    def test_la_w05_tokens_unchanged(self):
        assert [pt.mint_token("LA-W05", n) for n in range(1, 6)] == LEGACY_LA_W05

    def test_mint_is_deterministic_and_injective(self):
        first = [pt.mint_token("LA-W05", n) for n in range(1, 49)]
        second = [pt.mint_token("LA-W05", n) for n in range(1, 49)]
        assert first == second
        assert len(set(first)) == 48

    def test_mint_uses_legacy_alphabet(self):
        for n in range(1, 49):
            token = pt.mint_token("LA-W05", n)
            assert len(token) == pt.TOKEN_BODY_LEN + 1
            assert all(c in pt.ALPHABET for c in token)


class TestCurrentFormat:
    """current 由 secrets 隨機產生：不可從評量代碼推導，新紙本專用。"""

    def test_shape_and_alphabet(self):
        token = pt.mint_random_token()
        assert len(token) == pt.CURRENT_BODY_LEN + 1
        assert all(c in pt.CURRENT_ALPHABET for c in token)
        assert pt.token_format(token) == "current"

    def test_successive_tokens_are_independent(self):
        # 可推導性是 legacy 的已知弱點；current 必須不相關。
        a, b = pt.mint_random_token(), pt.mint_random_token()
        assert a != b
        assert pt.validate(a)[1] is True
        assert pt.validate(b)[1] is True

    def test_check_char_catches_every_single_substitution(self):
        body = "Q5X9CV2JRL"
        token = body + pt.damm_check_char(body)
        for index, original in enumerate(body):
            for replacement in pt.CURRENT_ALPHABET:
                if replacement == original:
                    continue
                mutated = body[:index] + replacement + body[index + 1:] + token[-1]
                assert pt.validate(mutated)[1] is False


class TestDualFormatValidation:
    """掃描端同時接受兩代；長度判別，非兩代長度一律拒絕。"""

    @pytest.mark.parametrize("token", LEGACY_LA_W05[:4] + CURRENT_TOKENS)
    def test_accepts_both_generations(self, token):
        normalized, valid = pt.validate(token)
        assert normalized == token
        assert valid is True

    @pytest.mark.parametrize("raw,expected", [
        ("9R9-JDG-W", "9R9JDGW"),
        ("Q5X-9CV-2JRLW", "Q5X9CV2JRLW"),
        ("PGD:9R9JDGW", "9R9JDGW"),
        ("PGD:Q5X9CV2JRLW", "Q5X9CV2JRLW"),
        ("  9r9jdgw  ", "9R9JDGW"),
    ])
    def test_strips_print_and_payload_wrappers(self, raw, expected):
        normalized, valid = pt.validate(raw)
        assert normalized == expected
        assert valid is True

    @pytest.mark.parametrize("bad", [
        "9R9JDGX",   # legacy 檢查碼被改
        "9R9JDGV",
        "Q5X9CV2JRLX",  # current 檢查碼被改
        "ABCDEFG",   # 不屬於任何一代的長度
        "9R9JD",
        "9R9JDGWX",
    ])
    def test_rejects_mutated_and_wrong_length(self, bad):
        assert pt.validate(bad)[1] is not True

    def test_legacy_alphabet_excludes_l(self):
        # L 在 current 的 32 字元集裡，但不在 legacy 的 31 字元集：
        # 7 字元含 L 不是合法 legacy token。
        assert "L" not in pt.ALPHABET
        assert "L" in pt.CURRENT_ALPHABET
        assert pt.validate("9R9JDGL")[1] is False

    def test_token_format_dispatch_by_length(self):
        assert pt.token_format("9R9JDGW") == "legacy"
        assert pt.token_format("Q5X9CV2JRLW") == "current"
        with pytest.raises(ValueError):
            pt.token_format("ABCDEFGH")


class TestHumanCode:
    """人眼碼：7 → ABC-DEF-G，11 → ABC-DEF-GHI-JK；去_dash_必須還原。"""

    def test_dash_layouts(self):
        assert pt.human_code("9R9JDGW") == "9R9-JDG-W"
        assert pt.human_code("Q5X9CV2JRLW") == "Q5X-9CV-2JR-LW"

    def test_human_code_round_trips(self):
        for token in LEGACY_LA_W05[:2] + CURRENT_TOKENS:
            assert pt.validate(pt.human_code(token)) == (token, True)

    def test_payload_prefix(self):
        assert pt.payload("9R9JDGW") == "PGD:9R9JDGW"
        assert pt.validate(pt.payload("Q5X9CV2JRLW")) == ("Q5X9CV2JRLW", True)
