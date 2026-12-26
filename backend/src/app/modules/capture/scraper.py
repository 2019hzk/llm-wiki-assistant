import asyncio
import io
import re
from datetime import UTC, datetime

import httpx
import trafilatura
from pypdf import PdfReader

from app.core.exceptions import ExternalServiceError, ValidationDomainError
from app.core.vault import VaultManager, render_markdown, slugify

BROWSER_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
SUPPORTED_UPLOAD_EXTS = (".md", ".txt", ".markdown", ".pdf")


def _extract_html_to_markdown(html: str, url: str) -> tuple[str, str]:
    meta = trafilatura.extract_metadata(html)
    title = meta.title.strip() if (meta and meta.title) else ""
    extracted = trafilatura.extract(
        html,
        output_format="markdown",
        include_links=True,
        include_tables=True,
        favor_recall=True,
    )
    if not extracted:
        extracted = _fallback_strip_html(html)
    if not title:
        match = re.search(r"<title[^>]*>(.*?)</title>", html, flags=re.DOTALL | re.IGNORECASE)
        title = re.sub(r"\s+", " ", match.group(1)).strip() if match else url
    return title, extracted


def _fallback_strip_html(html: str) -> str:
    text = re.sub(r"<script.*?</script>", "", html, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(r"<style.*?</style>", "", text, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(r"<[^>]+>", "\n", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


async def fetch_url_as_markdown(url: str) -> tuple[str, str]:
    headers = {"User-Agent": BROWSER_USER_AGENT}
    try:
        async with httpx.AsyncClient(
            follow_redirects=True, timeout=25.0, headers=headers
        ) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            html = resp.text
    except httpx.HTTPError as exc:
        raise ExternalServiceError(f"网页抓取失败: {exc}") from exc
    return await asyncio.to_thread(_extract_html_to_markdown, html, url)


def _extract_pdf_text(raw_bytes: bytes) -> str:
    try:
        reader = PdfReader(io.BytesIO(raw_bytes))
    except Exception as exc:
        raise ValidationDomainError(f"PDF 解析失败: {exc}") from exc
    pages: list[str] = []
    for idx, page in enumerate(reader.pages, start=1):
        txt = (page.extract_text() or "").strip()
        if txt:
            pages.append(f"## 第 {idx} 页\n\n{txt}")
    content = "\n\n".join(pages).strip()
    if not content:
        raise ValidationDomainError("PDF 未提取到可读文字（可能是纯扫描图片型 PDF）")
    return content


async def extract_upload_content(filename: str, raw_bytes: bytes) -> tuple[str, str]:
    lower_name = filename.lower()
    if not lower_name.endswith(SUPPORTED_UPLOAD_EXTS):
        raise ValidationDomainError("目前支持 .pdf / .md / .txt 文件导入")
    if lower_name.endswith(".pdf"):
        content = await asyncio.to_thread(_extract_pdf_text, raw_bytes)
        return "pdf", content
    content = raw_bytes.decode("utf-8", errors="replace").strip()
    if not content:
        raise ValidationDomainError("上传文件内容为空")
    return "file", content


def save_raw_document(
    vault: VaultManager,
    *,
    title: str,
    content: str,
    source_type: str,
    source_url: str | None = None,
) -> tuple[str, str]:
    now = datetime.now(UTC).astimezone()
    raw_id = f"raw_{now.strftime('%Y%m%d_%H%M%S')}"
    month_dir = now.strftime("%Y-%m")
    filename = f"{now.strftime('%Y%m%d-%H%M%S')}-{slugify(title)}.md"
    rel_path = f"raw/{month_dir}/{filename}"

    meta: dict[str, str] = {
        "id": raw_id,
        "title": title.strip() or "Untitled",
        "source_type": source_type,
        "captured_at": now.isoformat(timespec="seconds"),
        "status": "pending",
    }
    if source_url:
        meta["source_url"] = source_url
    md = render_markdown(meta, content.strip() + "\n")
    vault.write_text(rel_path, md, base="root")
    return raw_id, rel_path
