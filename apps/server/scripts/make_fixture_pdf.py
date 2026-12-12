"""Writes fixtures/chapter/electric-circuits.pdf, the sample chapter used by the demo and tests.

If you change the text, update pdf_sha256 in fixtures/tutor/electric-circuits.json.
"""

from datetime import UTC, datetime
from pathlib import Path

from fpdf import FPDF

OUT = Path(__file__).resolve().parents[3] / "fixtures" / "chapter" / "electric-circuits.pdf"

PAGES: list[tuple[str, list[str]]] = [
    (
        "Electric circuits",
        [
            "Electricity powers the lights, fans and pumps we use every day. In this chapter we "
            "look at what an electric current is and what it needs in order to flow.",
            "An electric current is a flow of electric charge. In metal wires the charge is "
            "carried by electrons. Current is measured in amperes (A) with an ammeter, which is "
            "always connected in series with the part of the circuit being measured.",
            "Charge flows only when there is a closed, unbroken path from one terminal of the "
            "cell to the other. This path is called an electric circuit. A switch opens or closes "
            "the path. When the switch is open, no current flows anywhere in a series circuit.",
        ],
    ),
    (
        "Potential difference and resistance",
        [
            "A cell pushes charge around a circuit. The size of this push between two points is "
            "the potential difference, measured in volts (V) with a voltmeter. A voltmeter is "
            "connected in parallel across the component.",
            "Every component opposes the flow of current to some extent. This opposition is its "
            "resistance, measured in ohms. A long, thin wire has more resistance than a short, "
            "thick wire of the same metal.",
            "Ohm's law states that, at a constant temperature, the current through a conductor is "
            "proportional to the potential difference across it: V = IR. If R stays the same and "
            "V doubles, the current I doubles.",
        ],
    ),
    (
        "Series and parallel circuits",
        [
            "In a series circuit the components are joined end to end, so the same current flows "
            "through each one. The total resistance is the sum of the individual resistances: "
            "R = R1 + R2 + R3.",
            "In a parallel circuit each component has its own branch across the same potential "
            "difference. The total resistance is less than the smallest branch resistance, and if "
            "one branch is broken the others keep working. Homes are wired in parallel for this "
            "reason.",
            "Questions: 1. A 6 V cell is connected to a 3 ohm resistor. What current flows? "
            "2. Two 4 ohm resistors are joined in series. What is their total resistance?",
        ],
    ),
]


def main() -> None:
    pdf = FPDF(format="A4")
    pdf.set_title("Electric circuits (SAHA sample chapter)")
    pdf.set_author("SAHA demo fixtures")
    # Fixed date keeps the file byte-identical, so its SHA-256 (used by fixtures/tutor) is stable.
    pdf.set_creation_date(datetime(2026, 1, 1, tzinfo=UTC))
    pdf.set_margins(20, 20, 20)
    for heading, paragraphs in PAGES:
        pdf.add_page()
        pdf.set_font("Helvetica", style="B", size=18)
        pdf.multi_cell(0, 10, heading)
        pdf.ln(4)
        pdf.set_font("Helvetica", size=12)
        for paragraph in paragraphs:
            pdf.multi_cell(0, 7, paragraph)
            pdf.ln(3)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    pdf.output(str(OUT))
    print(f"Wrote {OUT}")


if __name__ == "__main__":
    main()
