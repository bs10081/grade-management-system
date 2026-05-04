"""Legacy TUI entrypoint shim."""

from __future__ import annotations

import sys


UNSUPPORTED_MESSAGE = (
    "TUI mode is unsupported; use grade-tui or ./run.sh"
)


def main() -> None:
    """Legacy TUI entrypoint that exits with guidance for Console mode."""
    print(UNSUPPORTED_MESSAGE, file=sys.stderr)
    raise SystemExit(1)


if __name__ == "__main__":
    main()
