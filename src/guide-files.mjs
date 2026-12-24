import { InputError } from './engine.mjs';
import { guidePage, guidePageHeaders } from './guide-page.mjs';
import { runScript } from './page-check.mjs';

const printed = new Map(), keptPrints = 8;
const noPrinter = 'This device could not make the PDF. The HTML download works, and prints from any browser.';

// The PDF is made when someone asks for it, by playing the guide in dispatch's own browser.
async function printGuide(id, page) {
  if (!printed.has(id)) {
    if (printed.size >= keptPrints) printed.delete(printed.keys().next().value);
    printed.set(id, runScript('print-guide.mjs', JSON.stringify({ page }), { timeout: 60_000 }));
    printed.get(id).catch(() => printed.delete(id));
  }
  return printed.get(id).catch(() => { throw new InputError(noPrinter, 503); });
}

export const guideFileName = title => title.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80) || 'guide';
const attachment = (title, extension) => { const name = `${guideFileName(title)}.${extension}`; return `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`; };

// A guide opens as a sealed page, or downloads as one file.
export async function sendGuide(res, url, { id, guide }, html) {
  const page = guidePage(html, guide);
  if (url.searchParams.has('pdf')) {
    const pdf = await printGuide(id, page);
    res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': pdf.length, 'Content-Disposition': attachment(guide.title, 'pdf') }); res.end(pdf); return;
  }
  res.writeHead(200, { ...guidePageHeaders, ...(url.searchParams.has('download') && { 'Content-Disposition': attachment(guide.title, 'html') }) });
  res.end(page);
}
