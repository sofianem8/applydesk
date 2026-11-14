#!/usr/bin/env python3
"""ApplyDesk — extrait le texte d'un document de profil (CV, lettre, fiche) en Markdown léger.

Usage : python3 extract_text.py <fichier>
Formats : .docx (python-docx), .pdf (pymupdf), .rtf (textutil, macOS), .txt / .md (lecture directe).
Le texte est écrit sur stdout en UTF-8 ; code de sortie 0 en cas de succès.
Codes d'erreur : 2 module Python manquant, 3 format non pris en charge, 4 fichier illisible ou vide, 5 conversion échouée.
Les messages d'erreur (stderr) sont en français et destinés à être affichés tels quels dans l'application.
"""
from __future__ import annotations

import os
import re
import subprocess
import sys


def fail(code: int, message: str) -> None:
    sys.stderr.write(message.strip() + "\n")
    sys.exit(code)


def clean(text: str) -> str:
    """Normalise les fins de ligne, retire les espaces de fin et limite les lignes vides consécutives."""
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")
    lines = [re.sub(r"[ \t ]+$", "", ln) for ln in text.split("\n")]
    out: list[str] = []
    blank = 0
    for ln in lines:
        if ln.strip():
            blank = 0
            out.append(ln)
        else:
            blank += 1
            if blank <= 2:
                out.append("")
    return "\n".join(out).strip() + "\n"


# ---------------------------------------------------------------- .docx
def docx_to_markdown(path: str) -> str:
    try:
        import docx  # type: ignore
        from docx.table import Table  # type: ignore
        from docx.text.paragraph import Paragraph  # type: ignore
    except ImportError:
        fail(2, "Le module Python « python-docx » est absent : installe-le avec `python3 -m pip install python-docx`, puis réessaie.")

    document = docx.Document(path)
    parts: list[str] = []

    def paragraph_md(p) -> str:  # noqa: ANN001
        text = "".join(run.text for run in p.runs).strip() or p.text.strip()
        if not text:
            return ""
        style = (p.style.name if p.style is not None else "") or ""
        low = style.lower()
        m = re.match(r"(?:heading|titre)\s*(\d)", low)
        if m:
            level = min(int(m.group(1)), 4)
            return "#" * level + " " + text
        if low.startswith("title") or low == "titre":
            return "# " + text
        if "list" in low or "puce" in low or "liste" in low:
            return "- " + text
        # Puces saisies à la main (•, -, –) : on les uniformise
        if re.match(r"^[•◦▪‣●\-–—]\s+", text):
            return "- " + re.sub(r"^[•◦▪‣●\-–—]\s+", "", text)
        return text

    def table_md(t) -> str:  # noqa: ANN001
        rows: list[str] = []
        for row in t.rows:
            cells: list[str] = []
            seen: set[int] = set()
            for cell in row.cells:
                # les cellules fusionnées sont répétées par python-docx : on les dédoublonne
                key = id(cell._tc)
                if key in seen:
                    continue
                seen.add(key)
                cells.append(" ".join(cell.text.split()))
            if any(cells):
                rows.append("| " + " | ".join(cells) + " |")
        if not rows:
            return ""
        if len(rows) >= 2:
            ncol = rows[0].count("|") - 1
            rows.insert(1, "|" + " --- |" * max(ncol, 1))
        return "\n".join(rows)

    body = document.element.body
    for child in body.iterchildren():
        tag = child.tag.rsplit("}", 1)[-1]
        if tag == "p":
            md = paragraph_md(Paragraph(child, document))
            if md:
                parts.append(md)
        elif tag == "tbl":
            md = table_md(Table(child, document))
            if md:
                parts.append(md)

    # En-têtes et pieds de page : souvent le nom et les coordonnées sur un CV
    extra: list[str] = []
    for section in document.sections:
        for part in (section.header, section.footer):
            try:
                for p in part.paragraphs:
                    t = p.text.strip()
                    if t and t not in extra:
                        extra.append(t)
            except Exception:  # noqa: BLE001
                continue
    if extra:
        parts.append("\n".join(extra))
    return "\n\n".join(parts)


# ---------------------------------------------------------------- .pdf
def pdf_to_text(path: str) -> str:
    try:
        try:
            import pymupdf  # type: ignore
        except ImportError:
            import fitz as pymupdf  # type: ignore
    except ImportError:
        fail(2, "Le module Python « pymupdf » est absent : installe-le avec `python3 -m pip install pymupdf`, puis réessaie.")

    try:
        doc = pymupdf.open(path)
    except Exception as e:  # noqa: BLE001
        fail(4, f"Impossible d'ouvrir le PDF : {e}")
    pages: list[str] = []
    for i, page in enumerate(doc):
        text = page.get_text("text") or ""
        text = text.strip()
        if text:
            pages.append(f"<!-- page {i + 1} -->\n{text}")
    doc.close()
    if not pages:
        fail(4, "Aucun texte extractible dans ce PDF (document scanné ?). Exporte-le en texte ou en .docx, ou passe par le questionnaire.")
    return "\n\n".join(pages)


# ---------------------------------------------------------------- .rtf
def rtf_to_text(path: str) -> str:
    textutil = "/usr/bin/textutil"
    if not os.path.exists(textutil):
        fail(5, "Conversion RTF indisponible : « textutil » (macOS) est introuvable. Enregistre le document en .docx ou .txt.")
    try:
        r = subprocess.run([textutil, "-convert", "txt", "-stdout", path], capture_output=True, timeout=60, check=False)
    except subprocess.TimeoutExpired:
        fail(5, "La conversion RTF a dépassé 60 secondes.")
    if r.returncode != 0:
        fail(5, "La conversion RTF a échoué : " + (r.stderr.decode("utf-8", "replace").strip() or "erreur inconnue"))
    return r.stdout.decode("utf-8", "replace")


# ---------------------------------------------------------------- main
def main(argv: list[str]) -> int:
    if len(argv) != 2:
        fail(3, "Usage : extract_text.py <fichier .docx | .pdf | .rtf | .txt | .md>")
    path = argv[1]
    if not os.path.isfile(path):
        fail(4, f"Fichier introuvable : {path}")
    ext = os.path.splitext(path)[1].lower()
    if ext in (".docx", ".pdf", ".rtf"):
        # Un fichier corrompu ou protégé lève une exception du module de lecture : message court plutôt qu'une trace Python.
        try:
            text = {".docx": docx_to_markdown, ".pdf": pdf_to_text, ".rtf": rtf_to_text}[ext](path)
        except Exception as e:  # noqa: BLE001
            fail(5, f"Impossible de lire {os.path.basename(path)} (fichier corrompu ou protégé ?) : {e}")
    elif ext in (".txt", ".md", ".markdown"):
        with open(path, "rb") as fh:
            raw = fh.read()
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            text = raw.decode("latin-1")
    elif ext == ".doc":
        fail(3, "Le format .doc (Word 97-2003) n'est pas pris en charge : enregistre le fichier en .docx ou .pdf.")
    else:
        fail(3, f"Format non pris en charge ({ext or 'sans extension'}). Formats acceptés : .docx, .pdf, .rtf, .txt, .md.")
    text = clean(text)
    if not text.strip():
        fail(4, "Le document ne contient aucun texte lisible.")
    sys.stdout.buffer.write(text.encode("utf-8"))
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
