#!/usr/bin/env python3
"""
Prepare and optimize Chandana's 27-page archival notebook ("The Way She Saw Me")
into web-ready WebP page assets without ever modifying the archival PDF.

Usage:
  1) From the archival 27-page PDF (once PyMuPDF / pypdfium2 or pre-rendered PNGs are available):
       python scripts/prepare-keepsake-pages.py --pdf "path/to/The Way She Saw Me.pdf" --out "staging/the-way-she-saw-me"
  2) From 27 ordered page images (PNG/JPG/WEBP sorted naturally 1..27):
       python scripts/prepare-keepsake-pages.py --images-dir "path/to/exported-pages" --out "staging/the-way-she-saw-me"
  3) Local development sample notebook pages (explicit dev fixtures, never Chandana's real pages):
       python scripts/prepare-keepsake-pages.py --generate-dev-samples --out "dev-assets/the-way-she-saw-me"
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import List, Tuple

from PIL import Image, ImageDraw, ImageFont, ImageOps

EXPECTED_PAGE_COUNT = 27
MAX_LONG_EDGE_PX = 1800
WEBP_QUALITY = 92

BOOK_META = {
    "slug": "the-way-she-saw-me",
    "eyebrow": "OUR YASHNA WORLD · SPECIAL COLLECTION",
    "title": "The Way She Saw Me",
    "subtitle": "A Man with True Friendship",
    "dedication": "27 pages. Your handwriting. Your imagination. A part of our story I'll always keep.",
    "author_line": "AN ORIGINAL BOOK BY CHANDANA",
    "page_count": EXPECTED_PAGE_COUNT,
}


def natural_key(path: Path) -> Tuple:
    return tuple(
        int(part) if part.isdigit() else part.lower()
        for part in re.split(r"(\d+)", path.name)
    )


def optimize_pil_image(img: Image.Image) -> Image.Image:
    # Normalize EXIF orientation before resizing/saving, never alter handwriting contrast or tint.
    img = ImageOps.exif_transpose(img)
    if img.mode not in ("RGB", "RGBA"):
        img = img.convert("RGB")
    elif img.mode == "RGBA":
        bg = Image.new("RGB", img.size, (250, 246, 240))
        bg.paste(img, mask=img.split()[3])
        img = bg

    w, h = img.size
    longest = max(w, h)
    if longest > MAX_LONG_EDGE_PX:
        scale = MAX_LONG_EDGE_PX / float(longest)
        img = img.resize(
            (max(1, round(w * scale)), max(1, round(h * scale))),
            Image.Resampling.LANCZOS,
        )
    return img


def render_pdf_to_images(pdf_path: Path, tmp_dir: Path) -> List[Path]:
    if not pdf_path.exists() or not pdf_path.is_file():
        raise FileNotFoundError(f"PDF file not found: {pdf_path}")

    out_paths: List[Path] = []
    if importlib.util.find_spec("fitz"):
        import fitz  # type: ignore

        doc = fitz.open(str(pdf_path))
        try:
            if len(doc) != EXPECTED_PAGE_COUNT:
                raise ValueError(
                    f"Expected exactly {EXPECTED_PAGE_COUNT} pages in PDF, got {len(doc)}"
                )
            for idx, page in enumerate(doc, start=1):
                rect = page.rect
                zoom = min(3.0, max(2.0, MAX_LONG_EDGE_PX / max(rect.width, rect.height)))
                pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
                p = tmp_dir / f"raw-{idx:02d}.png"
                pix.save(str(p))
                out_paths.append(p)
        finally:
            doc.close()
        return out_paths

    if importlib.util.find_spec("pypdfium2"):
        import pypdfium2 as pdfium  # type: ignore

        pdf = pdfium.PdfDocument(str(pdf_path))
        try:
            if len(pdf) != EXPECTED_PAGE_COUNT:
                raise ValueError(
                    f"Expected exactly {EXPECTED_PAGE_COUNT} pages in PDF, got {len(pdf)}"
                )
            for idx in range(len(pdf)):
                page = pdf[idx]
                w, h = page.get_size()
                scale = min(3.0, max(2.0, MAX_LONG_EDGE_PX / max(w, h)))
                bitmap = page.render(scale=scale)
                pil = bitmap.to_pil()
                p = tmp_dir / f"raw-{idx + 1:02d}.png"
                pil.save(str(p), format="PNG")
                out_paths.append(p)
        finally:
            pdf.close()
        return out_paths

    # Fallback: check pdftoppm on PATH
    pdftoppm = subprocess.run(
        ["where" if os.name == "nt" else "which", "pdftoppm"],
        capture_output=True,
        text=True,
    )
    if pdftoppm.returncode == 0:
        prefix = tmp_dir / "raw"
        subprocess.run(
            ["pdftoppm", "-png", "-r", "220", str(pdf_path), str(prefix)],
            check=True,
        )
        raws = sorted(tmp_dir.glob("raw-*.png"), key=natural_key)
        if len(raws) != EXPECTED_PAGE_COUNT:
            raise ValueError(
                f"Expected {EXPECTED_PAGE_COUNT} rendered PNGs from pdftoppm, got {len(raws)}"
            )
        return raws

    if os.name == "nt":
        # Windows WinRT native PDF renderer fallback (reads archival PDF strictly read-only)
        ps_script = f"""
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {{ $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' }})[0]
$asTaskAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {{ $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' }})[0]

function AwaitOp($op, $type) {{
    $t = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
    $t.Wait(-1) | Out-Null
    return $t.Result
}}
function AwaitAct($act) {{
    $t = $asTaskAction.Invoke($null, @($act))
    $t.Wait(-1) | Out-Null
}}

$pdfFile = AwaitOp ([Windows.Storage.StorageFile]::GetFileFromPathAsync('{str(pdf_path.resolve()).replace("'", "''")}')) ([Windows.Storage.StorageFile])
$pdfDoc = AwaitOp ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($pdfFile)) ([Windows.Data.Pdf.PdfDocument])
if ($pdfDoc.PageCount -ne {EXPECTED_PAGE_COUNT}) {{
    throw "Expected exactly {EXPECTED_PAGE_COUNT} pages in PDF, got $($pdfDoc.PageCount)"
}}

for ($i = 0; $i -lt $pdfDoc.PageCount; $i++) {{
    $page = $pdfDoc.GetPage([uint32]$i)
    $memStream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
    try {{
        AwaitAct ($page.RenderToStreamAsync($memStream))
        $memStream.Seek(0)
        $size = [uint32]$memStream.Size
        $reader = New-Object Windows.Storage.Streams.DataReader($memStream.GetInputStreamAt(0))
        AwaitOp ($reader.LoadAsync($size)) ([uint32]) | Out-Null
        $bytes = New-Object byte[] $size
        $reader.ReadBytes($bytes)
        $reader.Dispose()
        $outPath = Join-Path '{str(tmp_dir.resolve()).replace("'", "''")}' ("raw-{{0:D2}}.png" -f ($i + 1))
        [System.IO.File]::WriteAllBytes($outPath, $bytes)
    }} finally {{
        $memStream.Dispose()
        $page.Dispose()
    }}
}}
"""
        subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_script],
            check=True,
        )
        raws = sorted(tmp_dir.glob("raw-*.png"), key=natural_key)
        if len(raws) != EXPECTED_PAGE_COUNT:
            raise ValueError(
                f"Expected {EXPECTED_PAGE_COUNT} rendered PNGs from Windows PDF renderer, got {len(raws)}"
            )
        return raws

    raise RuntimeError(
        "No PDF renderer available locally (PyMuPDF/fitz, pypdfium2, or pdftoppm). "
        "Install one (e.g. `pip install pymupdf`) or pass --images-dir with the 27 page images."
    )


def generate_dev_notebook_image(page_num: int) -> Image.Image:
    """Create a realistic local dev sample page preserving 27-page notebook proportions (cover, 24 pages, 2 blank pages)."""
    w, h = 1120, 1500
    is_cover = page_num == 1
    is_blank = page_num >= 26

    if is_cover:
        img = Image.new("RGB", (w, h), (47, 34, 38))
        draw = ImageDraw.Draw(img)
        # Subtle notebook spine & brass border
        draw.rectangle([0, 0, 56, h], fill=(34, 24, 27))
        draw.rectangle([92, 92, w - 92, h - 92], outline=(185, 143, 85), width=4)
        draw.rectangle([108, 108, w - 108, h - 108], outline=(185, 143, 85), width=1)
        # Cream nameplate label
        draw.rounded_rectangle([180, 440, w - 180, 960], radius=24, fill=(250, 246, 240), outline=(185, 143, 85), width=3)
        font_lg = ImageFont.load_default(size=44)
        font_md = ImageFont.load_default(size=24)
        font_sm = ImageFont.load_default(size=20)
        draw.text((w // 2, 540), "THE WAY SHE SAW ME", fill=(43, 33, 36), font=font_lg, anchor="mm")
        draw.text((w // 2, 620), "A Man with True Friendship", fill=(168, 72, 90), font=font_md, anchor="mm")
        draw.line([(310, 690), (w - 310, 690)], fill=(185, 143, 85), width=2)
        draw.text((w // 2, 760), "LOCAL DEV SAMPLE COVER (PAGE 1 OF 27)", fill=(122, 107, 110), font=font_sm, anchor="mm")
        draw.text((w // 2, 830), "ORIGINAL BOOK BY CHANDANA", fill=(43, 33, 36), font=font_sm, anchor="mm")
        return img

    # Warm cream ruled notebook paper
    img = Image.new("RGB", (w, h), (251, 247, 238))
    draw = ImageDraw.Draw(img)
    is_left = page_num % 2 == 0
    gutter_x = w - 34 if is_left else 34
    draw.rectangle([gutter_x - 34 if is_left else 0, 0, w if is_left else 34, h], fill=(242, 234, 220))
    margin_x = 128 if not is_left else w - 128
    draw.line([(margin_x, 0), (margin_x, h)], fill=(214, 152, 158), width=2)

    for y in range(160, h - 100, 48):
        draw.line([(72, y), (w - 72, y)], fill=(216, 223, 230), width=2)

    font_hd = ImageFont.load_default(size=34)
    font_bd = ImageFont.load_default(size=24)
    font_ft = ImageFont.load_default(size=20)

    if is_blank:
        draw.text(
            (w // 2, h // 2 - 20),
            f"Final Blank Notebook Page ({page_num} of 27)",
            fill=(155, 142, 136),
            font=font_bd,
            anchor="mm",
        )
        draw.text(
            (w // 2, h // 2 + 24),
            "Preserved from original 27-page notebook",
            fill=(175, 164, 158),
            font=font_ft,
            anchor="mm",
        )
    else:
        draw.text((160, 118), f"Dev Sample Notebook - Page {page_num}", fill=(168, 72, 90), font=font_hd)
        sample_lines = [
            f"Sample entry {page_num} of 27 (awaiting Chandana's original PDF upload).",
            "Preserves authentic aspect ratio, ruling lines, spine shadow & zoom clarity.",
            "Handwritten sketches, ink strokes & page details stay untinted in Dark/Eye-Care.",
            "Flip with mouse click, edge drag, touch swipe, or Left/Right arrow keys.",
        ]
        for idx, line in enumerate(sample_lines):
            draw.text((160, 222 + idx * 96), line, fill=(43, 33, 36), font=font_bd)
        # Decorative sketch doodle card on sample page
        draw.rounded_rectangle([180, 680, w - 180, 1140], radius=18, outline=(168, 72, 90), width=3, fill=(247, 239, 231))
        draw.text((w // 2, 890), f"Illustration Placeholder - Page {page_num}", fill=(122, 107, 110), font=font_bd, anchor="mm")
        draw.text((w // 2, 935), "Handwritten ink legibility calibration target", fill=(168, 72, 90), font=font_ft, anchor="mm")

    draw.text((w // 2, h - 56), f"{page_num}", fill=(122, 107, 110), font=font_ft, anchor="mm")
    return img


def write_pages(sources: List[Tuple[int, Image.Image]], out_dir: Path, blank_pages: set[int]) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    pages_meta = []
    total_bytes = 0

    for page_num, pil_img in sources:
        optimized = optimize_pil_image(pil_img)
        filename = f"page-{page_num:02d}.webp"
        target = out_dir / filename
        optimized.save(str(target), format="WEBP", quality=WEBP_QUALITY, method=6)
        file_size = target.stat().st_size
        total_bytes += file_size
        w, h = optimized.size
        is_cover = page_num == 1
        is_blank = page_num in blank_pages

        alt_text = (
            "Cover of The Way She Saw Me notebook by Chandana"
            if is_cover
            else (
                f"Page {page_num} of 27 — Final blank notebook page"
                if is_blank
                else (
                    "Back cover of The Way She Saw Me notebook by Chandana"
                    if page_num == EXPECTED_PAGE_COUNT
                    else f"Page {page_num} of 27 from The Way She Saw Me by Chandana"
                )
            )
        )
        pages_meta.append(
            {
                "page_number": page_num,
                "file_name": filename,
                "is_cover": is_cover,
                "is_blank": is_blank,
                "width": w,
                "height": h,
                "file_size": file_size,
                "mime_type": "image/webp",
                "alt_text": alt_text,
            }
        )

    manifest = {
        **BOOK_META,
        "total_bytes": total_bytes,
        "pages": pages_meta,
    }
    (out_dir / "manifest.json").write_text(
        json.dumps(manifest, indent=2),
        encoding="utf-8",
    )
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description="Prepare 27 keepsake book WebP pages cleanly.")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--pdf", type=Path, help="Path to Chandana's archival 27-page PDF (read-only).")
    group.add_argument("--images-dir", type=Path, help="Directory of 27 ordered page images.")
    group.add_argument("--generate-dev-samples", action="store_true", help="Generate 27 local development sample pages.")
    parser.add_argument("--out", type=Path, required=True, help="Output directory for prepared WebP pages and manifest.json.")
    parser.add_argument(
        "--blank-pages",
        type=str,
        default=None,
        help="Optional comma-separated page numbers to mark is_blank=true (defaults empty for archival PDF/images; 26,27 for dev samples).",
    )
    args = parser.parse_args()

    if args.blank_pages is not None:
        blank_pages = {
            int(tok.strip())
            for tok in args.blank_pages.split(",")
            if tok.strip().isdigit()
        }
    elif args.generate_dev_samples:
        blank_pages = {26, 27}
    else:
        blank_pages = set()
    sources: List[Tuple[int, Image.Image]] = []

    if args.generate_dev_samples:
        for i in range(1, EXPECTED_PAGE_COUNT + 1):
            sources.append((i, generate_dev_notebook_image(i)))
        manifest = write_pages(sources, args.out, blank_pages)
    elif args.images_dir is not None:
        imgs = sorted(
            [p for p in args.images_dir.iterdir() if p.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"}],
            key=natural_key,
        )
        if len(imgs) != EXPECTED_PAGE_COUNT:
            raise ValueError(f"Expected {EXPECTED_PAGE_COUNT} images in {args.images_dir}, found {len(imgs)}")
        for idx, p in enumerate(imgs, start=1):
            with Image.open(p) as im:
                sources.append((idx, im.copy()))
        manifest = write_pages(sources, args.out, blank_pages)
    else:
        with tempfile.TemporaryDirectory() as tmp:
            raws = render_pdf_to_images(args.pdf, Path(tmp))
            for idx, p in enumerate(raws, start=1):
                with Image.open(p) as im:
                    sources.append((idx, im.copy()))
            manifest = write_pages(sources, args.out, blank_pages)

    sizes = [p["file_size"] for p in manifest["pages"]]
    print(
        json.dumps(
            {
                "output_dir": str(args.out),
                "page_count": manifest["page_count"],
                "total_bytes": manifest["total_bytes"],
                "min_bytes": min(sizes),
                "max_bytes": max(sizes),
                "sample_dims": f"{manifest['pages'][0]['width']}x{manifest['pages'][0]['height']}",
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
