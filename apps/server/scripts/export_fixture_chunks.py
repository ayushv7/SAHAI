"""Writes fixtures/chapter/electric-circuits.chunks.json: the sample chapter, chunked by the server.

The web tests rank and cite against these real chunks. tests/test_fixtures.py fails when the file
is out of date; rerun this script after changing the PDF, the notes or the chunker.
"""

import json

from saha_server.config import REPO_ROOT
from saha_server.fixture_chunks import sample_chapter_chunks

OUT = REPO_ROOT / "fixtures" / "chapter" / "electric-circuits.chunks.json"


def main() -> None:
    OUT.write_text(json.dumps(sample_chapter_chunks(), indent=2, ensure_ascii=False) + "\n")
    print(f"Wrote {OUT}")


if __name__ == "__main__":
    main()
