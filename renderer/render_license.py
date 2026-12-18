#!/usr/bin/env python3
"""Fill a private copy of a BeatSend Word contract. JSON arrives only via stdin."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

from docx import Document
from docx.oxml.ns import qn

ROOT = Path(__file__).resolve().parent.parent
HANGUL = re.compile(r'[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]')


def stage_font(profile):
    font = ROOT / (os.environ.get('BEATSEND_FONT_PATH') or 'templates/fonts/NotoSansKR.ttf')
    if not font.is_file():
        raise FileNotFoundError(font)
    target = profile / 'user' / 'fonts' / 'NotoSansKR.ttf'
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        target.symlink_to(font)
    except OSError:
        shutil.copyfile(font, target)


def header_paragraphs(doc):
    for section in doc.sections:
        for header in (section.header, section.first_page_header, section.even_page_header):
            if not header.is_linked_to_previous:
                yield from header.paragraphs


def bind_korean_fonts(paragraph):
    for run in paragraph.runs:
        if not HANGUL.search(run.text):
            continue
        fonts = run._r.get_or_add_rPr().get_or_add_rFonts()
        fonts.set(qn('w:eastAsia'), 'Noto Sans KR')
        for attr in ('w:ascii', 'w:hAnsi'):
            if fonts.get(qn(attr)) == 'Arial Unicode MS':
                fonts.set(qn(attr), 'Times New Roman')


def replace_spans(paragraph, replacements, *, clear_highlight=False):
    """Apply original text offsets right-to-left, preserving unaffected runs and styles."""
    runs = paragraph.runs
    spans = []
    offset = 0
    for run in runs:
        spans.append((offset, offset + len(run.text), run))
        offset += len(run.text)
    for start, end, value in sorted(replacements, reverse=True):
        for left, right, run in spans:
            if left >= end or right <= start or left == right:
                continue
            if clear_highlight:
                run.font.highlight_color = None
            prefix = run.text[:max(0, start - left)]
            suffix = run.text[max(0, end - left):]
            run.text = prefix + (value if left <= start < right else '') + suffix


def text_of(paragraph):
    return ''.join(run.text for run in paragraph.runs)


def fill_fields(doc, fields):
    replace_fields(doc, fields)
    for paragraph in doc.paragraphs:
        bind_korean_fonts(paragraph)
    for paragraph in header_paragraphs(doc):
        bind_korean_fonts(paragraph)


def replace_fields(doc, fields):
    first = doc.paragraphs[0]
    text = text_of(first)
    tier = fields['licenseType']
    if fields['contractLayout'] == 'title':
        title = re.search(r'[“"](.+?)[”"]\s+' + re.escape(tier) + r' LICENSE CONTRACT\s*\|\s*(.+?)\s*$', text)
        if not title:
            raise ValueError('Unexpected contract title')
        replace_spans(first, [(*title.span(1), fields['beatName']), (*title.span(2), fields['customerName'])])
        return
    if fields['contractLayout'] != 'full':
        raise ValueError('Unknown license')
    # Locate all spans before inserting user text, even when it resembles a marker.
    mapping = {'{{' + key + '}}': key for key in ('effectiveDate', 'customerName', 'beatName', 'price')}
    if any(text.count(key) != 1 for key in mapping):
        raise ValueError('Unexpected contract fields')
    replace_spans(first, [(text.index(k), text.index(k) + len(k), fields[v]) for k, v in mapping.items()],
                  clear_highlight=True)
    writers = 0
    for paragraph in doc.paragraphs[1:]:
        writer = re.match(r'\s*(\{\{customerName\}\}),', text_of(paragraph))
        if writer:
            replace_spans(paragraph, [(*writer.span(1), fields['customerName'])], clear_highlight=True)
            writers += 1
    invoices = 0
    for paragraph in header_paragraphs(doc):
        matches = list(re.finditer(r'Invoice#\s*(\{\{invoiceNumber\}\})', text_of(paragraph)))
        replace_spans(paragraph, [(*m.span(1), fields['invoiceNumber']) for m in matches])
        invoices += len(matches)
    if not invoices or not writers:
        raise ValueError('Missing writer or invoice')


def main():
    template, output = map(Path, sys.argv[1:])
    fields = json.load(sys.stdin)
    office = Path('/Applications/LibreOffice.app/Contents/MacOS/soffice')
    executable = str(office) if os.access(office, os.X_OK) else shutil.which('soffice')
    if not executable or output.suffix.lower() != '.pdf':
        raise ValueError('Invalid renderer configuration')
    with tempfile.TemporaryDirectory(prefix='beat-license-') as folder:
        root = Path(folder).resolve()
        doc = Document(template)
        fill_fields(doc, fields)
        source = root / 'license.docx'
        doc.save(source)
        profile = root / 'lo-profile'
        stage_font(profile)
        subprocess.run([executable, '--headless', '-env:UserInstallation=' + profile.as_uri(),
                        '--convert-to', 'pdf', '--outdir', str(root), str(source)],
                       check=True, timeout=90, capture_output=True, shell=False)
        pdf = source.with_suffix('.pdf').read_bytes()
        if not pdf.startswith(b'%PDF-') or len(pdf) <= 5:
            raise ValueError('Invalid PDF')
        with os.fdopen(os.open(output, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), 'wb') as dest:
            dest.write(pdf)
        print(f'OK:{len(pdf)}')


if __name__ == '__main__':
    try:
        main()
    except Exception:
        sys.exit('License render failed.')
