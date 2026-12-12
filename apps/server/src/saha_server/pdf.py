"""PDF text extraction."""

from io import BytesIO

from pypdf import PdfReader
from pypdf.errors import PdfReadError


class UnreadablePdfError(ValueError):
    """The upload is not a PDF we can open."""


def extract_pages(data: bytes) -> list[str]:
    """Returns the text of each page. Scanned pages come back as empty strings."""
    try:
        reader = PdfReader(BytesIO(data))
        if reader.is_encrypted:
            raise UnreadablePdfError("This PDF is password-protected.")
        return [page.extract_text() or "" for page in reader.pages]
    except PdfReadError as error:
        raise UnreadablePdfError("This file could not be read as a PDF.") from error
