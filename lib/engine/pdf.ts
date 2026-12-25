// Minimal, dependency-free PDF writer for audit reports.
// Renders Markdown-ish text as A4 pages using the built-in Courier fonts (WinAnsi) with word wrapping,
// headings, page numbers and a valid xref table — no browser or native library needed on the server.

type PdfFont = 'F1' | 'F2'; // Courier, Courier-Bold

interface Line {
  text: string;
  font: PdfFont;
  size: number;
}

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN_X = 48;
const MARGIN_TOP = 52;
const MARGIN_BOTTOM = 46;
const USABLE_W = PAGE_W - MARGIN_X * 2;

function sanitize(s: string): string {
  return String(s || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u2022\u25cf\u25aa]/g, '-')
    .replace(/[\t]/g, '  ')
    .replace(/[^\x20-\x7e]/g, '?');
}

function wrap(text: string, font: PdfFont, size: number): string[] {
  // Courier is monospaced: every glyph is 0.6em wide in both Courier and Courier-Bold.
  const charW = 0.6 * size;
  const maxChars = Math.max(20, Math.floor(USABLE_W / charW));
  const clean = sanitize(text).replace(/\s+$/, '');
  if (!clean) return [''];
  const out: string[] = [];
  let current = '';
  for (const word of clean.split(/\s+/)) {
    if (word.length > maxChars) {
      if (current) {
        out.push(current);
        current = '';
      }
      let rest = word;
      while (rest.length > maxChars) {
        out.push(rest.slice(0, maxChars));
        rest = rest.slice(maxChars);
      }
      current = rest;
      continue;
    }
    if (!current) current = word;
    else if (current.length + 1 + word.length <= maxChars) current += ` ${word}`;
    else {
      out.push(current);
      current = word;
    }
  }
  if (current) out.push(current);
  return out.length ? out : [''];
}

function markdownToLines(markdown: string): Line[] {
  const lines: Line[] = [];
  const push = (raw: string, style: { font?: PdfFont; size?: number; indent?: number } = {}) => {
    const font = style.font || 'F1';
    const size = style.size || 9;
    const prefix = style.indent ? ' '.repeat(style.indent) : '';
    for (const part of wrap(prefix + raw, font, size)) lines.push({ text: part, font, size });
  };

  let inCode = false;
  for (const rawLine of String(markdown || '').split(/\r?\n/)) {
    const line = rawLine.replace(/\s+$/, '');
    if (/^\s*```/.test(line)) {
      inCode = !inCode;
      lines.push({ text: '', font: 'F1', size: 6 });
      continue;
    }
    if (inCode) {
      push(line || ' ', { font: 'F1', size: 8, indent: 2 });
      continue;
    }
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const text = heading[2].replace(/\*\*/g, '').replace(/`/g, '');
      if (level === 1) {
        lines.push({ text: '', font: 'F1', size: 6 });
        push(text, { font: 'F2', size: 15 });
        push('='.repeat(Math.min(64, sanitize(text).length)), { font: 'F1', size: 9 });
        lines.push({ text: '', font: 'F1', size: 6 });
      } else if (level === 2) {
        lines.push({ text: '', font: 'F1', size: 8 });
        push(text.toUpperCase(), { font: 'F2', size: 11.5 });
        push('-'.repeat(Math.min(64, sanitize(text).length)), { font: 'F1', size: 9 });
      } else {
        lines.push({ text: '', font: 'F1', size: 5 });
        push(text, { font: 'F2', size: level === 3 ? 10 : 9.5 });
      }
      continue;
    }
    if (/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line)) continue; // table separator
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const cells = line
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.replace(/\*\*/g, '').replace(/`/g, '').trim());
      push(`- ${cells.join(' | ')}`, { size: 8.5 });
      continue;
    }
    const cleaned = line
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/__(.+?)__/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1 ($2)');
    if (/^\s*$/.test(cleaned)) {
      lines.push({ text: '', font: 'F1', size: 6 });
      continue;
    }
    if (/^\s{2,}/.test(cleaned)) push(cleaned.trim(), { indent: 3 });
    else if (/^\s*[-*]\s+/.test(cleaned)) push(`- ${cleaned.replace(/^\s*[-*]\s+/, '')}`);
    else if (/^\s*\d+\.\s+/.test(cleaned)) push(cleaned.trim());
    else push(cleaned);
  }
  return lines;
}

function pdfEscape(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

export function markdownToPdf(title: string, markdown: string): Buffer {
  const all = markdownToLines(markdown);
  // Paginate
  const pages: { lines: Line[]; yStart: number }[] = [];
  let current: Line[] = [];
  let y = PAGE_H - MARGIN_TOP;
  const minY = MARGIN_BOTTOM;
  for (const line of all) {
    const lineH = line.size + 4.2;
    if (y - lineH < minY) {
      pages.push({ lines: current, yStart: PAGE_H - MARGIN_TOP });
      current = [];
      y = PAGE_H - MARGIN_TOP;
    }
    current.push(line);
    y -= lineH;
  }
  pages.push({ lines: current, yStart: PAGE_H - MARGIN_TOP });
  if (pages.length === 0) pages.push({ lines: [], yStart: PAGE_H - MARGIN_TOP });

  const pageCount = pages.length;
  const footerTitle = sanitize(title).slice(0, 70);

  // Object layout: 1 catalog, 2 pages, 3 font regular, 4 font bold, then page/content pairs.
  const objects: string[] = [];
  const pageObjNums: number[] = [];
  const contentStreams: string[] = [];

  pages.forEach((page, idx) => {
    let stream = '';
    stream += 'BT\n';
    let curY = page.yStart;
    for (const line of page.lines) {
      const lineH = line.size + 4.2;
      curY -= lineH;
      if (line.text) {
        stream += `/${line.font} ${line.size} Tf 1 0 0 1 ${MARGIN_X} ${curY.toFixed(2)} Tm (${pdfEscape(sanitize(line.text))}) Tj\n`;
      }
    }
    // Footer: report title + page number
    stream += `/F1 7.5 Tf 1 0 0 1 ${MARGIN_X} ${(MARGIN_BOTTOM - 24).toFixed(2)} Tm (${pdfEscape(footerTitle)}) Tj\n`;
    const footerRight = `Page ${idx + 1} of ${pageCount}`;
    stream += `/F1 7.5 Tf 1 0 0 1 ${(PAGE_W - MARGIN_X - footerRight.length * 4.5).toFixed(2)} ${(MARGIN_BOTTOM - 24).toFixed(2)} Tm (${pdfEscape(footerRight)}) Tj\n`;
    stream += 'ET\n';
    contentStreams.push(stream);
  });

  // Build objects
  const pageStart = 5;
  for (let i = 0; i < pageCount; i++) pageObjNums.push(pageStart + i * 2);
  objects.push(`<< /Type /Catalog /Pages 2 0 R >>`); // 1
  objects.push(`<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageCount} >>`); // 2
  objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>`); // 3
  objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>`); // 4

  for (let i = 0; i < pageCount; i++) {
    const contentNum = pageObjNums[i] + 1;
    const stream = contentStreams[i];
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNum} 0 R >>`
    );
    objects.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}endstream`);
  }

  // Assemble file with valid xref offsets
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets: number[] = [];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n`;
  out += '0000000000 65535 f \n';
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
