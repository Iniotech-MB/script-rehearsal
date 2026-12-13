/**
 * Pulls the text out of a script PDF on the phone, page by page, keeping line breaks
 * (speaker names and lyrics depend on them). Nothing leaves the device here.
 */
export async function pdfPages(data: ArrayBuffer): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const workerUrl = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: new Uint8Array(data) });
  const doc = await task.promise;
  const pages: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    let text = '';
    let lastY: number | null = null;
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const y = item.transform[5];
      if (lastY !== null && Math.abs(y - lastY) > 2) text += '\n';
      else if (text && !text.endsWith(' ') && item.str && !item.str.startsWith(' ')) text += ' ';
      text += item.str;
      if (item.hasEOL) { text += '\n'; lastY = null; continue; }
      lastY = y;
    }
    pages.push(text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim());
    page.cleanup();
  }
  await task.destroy();
  return pages;
}

/** A plain-text script: split on form feeds if present, else into ~3,000-character pages. */
export function textPages(text: string): string[] {
  if (text.includes('\f')) return text.split('\f').map((p) => p.trim());
  const lines = text.split(/\r?\n/);
  const pages: string[] = [];
  let cur: string[] = [];
  let len = 0;
  for (const l of lines) {
    cur.push(l);
    len += l.length + 1;
    if (len > 3000) { pages.push(cur.join('\n')); cur = []; len = 0; }
  }
  if (cur.length) pages.push(cur.join('\n'));
  return pages;
}
