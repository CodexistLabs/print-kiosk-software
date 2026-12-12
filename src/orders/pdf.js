// Tiny text-only PDF writer (Helvetica, WinAnsi). Enough for an order ticket without a dependency.
const A5 = { width: 419.53, height: 595.28 };

// Characters outside Latin-1 cannot be shown with the standard fonts; replace them.
function pdfString(text) {
  let out = '';
  for (const ch of String(text)) {
    const code = ch.codePointAt(0);
    if (code === 0x28 || code === 0x29 || code === 0x5c) out += `\\${ch}`;
    else if (code >= 0x20 && code < 0x7f) out += ch;
    else if (code >= 0xa0 && code <= 0xff) out += `\\${code.toString(8).padStart(3, '0')}`;
    else out += '?';
  }
  return `(${out})`;
}

// Approximate Helvetica glyph widths (in em) by character class; close enough to right-align text.
function charWidth(ch, bold) {
  if (/[0-9]/.test(ch)) return 0.556;
  if (/[A-Z]/.test(ch)) return ch === 'I' ? 0.278 : ch === 'M' || ch === 'W' ? 0.833 : bold ? 0.722 : 0.667;
  if (/[a-z]/.test(ch)) return /[ijl]/.test(ch) ? 0.222 : /[mw]/.test(ch) ? 0.833 : bold ? 0.556 : 0.5;
  if (/[ .,:;'!|]/.test(ch)) return 0.278;
  if (/[()\-]/.test(ch)) return 0.333;
  return 0.556;
}

export function approxWidth(text, size, bold = false) {
  let em = 0;
  for (const ch of String(text)) em += charWidth(ch, bold);
  return em * size;
}

export function createPage() {
  const ops = [];
  return {
    width: A5.width,
    height: A5.height,
    text(x, y, text, { size = 10, bold = false, align = 'left' } = {}) {
      const w = approxWidth(text, size, bold);
      const tx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
      ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${tx.toFixed(2)} ${y.toFixed(2)} Td ${pdfString(text)} Tj ET`);
    },
    line(x1, y1, x2, y2, width = 0.8) {
      ops.push(`${width} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
    },
    box(x, y, w, h, width = 1.2) {
      ops.push(`${width} w ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`);
    },
    content: () => ops.join('\n'),
  };
}

export function buildPdf(pages) {
  const objects = [];
  const add = (body) => objects.push(body) && objects.length;

  const catalogId = add(null);
  const pagesId = add(null);
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

  const kids = pages.map((page) => {
    const stream = Buffer.from(page.content(), 'latin1');
    const contentId = add(`<< /Length ${stream.length} >>\nstream\n${stream.toString('latin1')}\nendstream`);
    return add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${A5.width} ${A5.height}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${contentId} 0 R >>`);
  });
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;

  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// One page per image, each page exactly the print size. jpeg buffers are embedded as-is (DCTDecode).
// pages: [{ jpeg: Buffer, pxWidth, pxHeight, widthPt, heightPt, copies }]
export function buildImagePdf(pages) {
  const parts = [];
  const objects = [];
  const add = (body) => objects.push(body) && objects.length;
  const catalogId = add(null);
  const pagesId = add(null);
  const kids = [];

  pages.forEach((pg, i) => {
    const imgId = add({ stream: pg.jpeg, dict: `<< /Type /XObject /Subtype /Image /Width ${pg.pxWidth} /Height ${pg.pxHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpeg.length} >>` });
    const draw = Buffer.from(`q ${pg.widthPt.toFixed(2)} 0 0 ${pg.heightPt.toFixed(2)} 0 0 cm /Im${i} Do Q`, 'latin1');
    const contentId = add({ stream: draw, dict: `<< /Length ${draw.length} >>` });
    for (let c = 0; c < pg.copies; c += 1) {
      kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pg.widthPt.toFixed(2)} ${pg.heightPt.toFixed(2)}] /Resources << /XObject << /Im${i} ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`));
    }
  });
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;

  let size = 0;
  const push = (b) => { parts.push(b); size += b.length; };
  push(Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1'));
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(size);
    if (typeof body === 'string') {
      push(Buffer.from(`${i + 1} 0 obj\n${body}\nendobj\n`, 'latin1'));
    } else {
      push(Buffer.from(`${i + 1} 0 obj\n${body.dict}\nstream\n`, 'latin1'));
      push(body.stream);
      push(Buffer.from('\nendstream\nendobj\n', 'latin1'));
    }
  });
  const xref = size;
  let tail = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) tail += `${String(o).padStart(10, '0')} 00000 n \n`;
  tail += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  push(Buffer.from(tail, 'latin1'));
  return Buffer.concat(parts);
}
