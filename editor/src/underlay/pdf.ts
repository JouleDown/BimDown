// PDF page → raster for display, via pdf.js (loaded on first use).

import { readRatio } from './pdfScale.ts';

/** Longest side of the rendered bitmap, in pixels. */
const MAX_RENDER_PX = 4096;

export interface RenderedPage {
  /** Object URL of a PNG */
  url: string;
  /** Page size in PDF points (1/72 in) — the underlay's local units */
  width: number;
  height: number;
  pageCount: number;
}

type PdfJs = typeof import('pdfjs-dist');
let pdfjsPromise: Promise<PdfJs> | null = null;

// The legacy build carries its own polyfills: the modern one needs Promise.try
// and newer, which Safari before 18.2 lacks (a PDF then never opened).
function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs') as Promise<PdfJs>,
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]).then(([pdfjs, worker]) => {
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjs;
  });
  return pdfjsPromise;
}

export interface PdfPageInfo {
  page: number;
  /** Size in points */
  width: number;
  height: number;
  /** N of the 1:N written on it, when that is clear */
  ratio: number | null;
}

/** Longest side of a page's thumbnail, in pixels. */
const THUMB_PX = 160;

/** Size and written scale of every page. */
export async function readPdfPages(bytes: ArrayBuffer): Promise<PdfPageInfo[]> {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
  try {
    const pages: PdfPageInfo[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const { width, height } = page.getViewport({ scale: 1 });
      // A scan has no text, and text that can't be read is no reason to refuse the page
      const text = await page.getTextContent()
        .then(c => c.items.map(i => ('str' in i ? i.str + (i.hasEOL ? '\n' : ' ') : '')).join(''), () => '');
      pages.push({ page: n, width, height, ratio: readRatio(text, { width, height }) });
    }
    return pages;
  } finally {
    void doc.destroy();
  }
}

/** Small pictures of the pages, one after the other; stops when `signal` aborts. */
export async function renderThumbs(bytes: ArrayBuffer, onThumb: (page: number, url: string) => void, signal: AbortSignal): Promise<void> {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
  try {
    for (let n = 1; n <= doc.numPages && !signal.aborted; n++) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: THUMB_PX / Math.max(base.width, base.height) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise;
      if (!signal.aborted) onThumb(n, canvas.toDataURL());
    }
  } finally {
    void doc.destroy();
  }
}

export async function renderPdfPage(bytes: ArrayBuffer, pageNumber: number): Promise<RenderedPage> {
  const pdfjs = await loadPdfJs();
  // pdf.js takes ownership of (detaches) the buffer it is given.
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
  try {
    const n = Math.min(Math.max(1, pageNumber), doc.numPages);
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(MAX_RENDER_PX / Math.max(base.width, base.height), 6);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is unavailable');
    // Transparent paper: the plan grid stays visible through blank areas.
    await page.render({ canvas, canvasContext: ctx, viewport, background: 'rgba(0,0,0,0)' }).promise;
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Could not rasterize the PDF page');
    return { url: URL.createObjectURL(blob), width: base.width, height: base.height, pageCount: doc.numPages };
  } finally {
    void doc.destroy();
  }
}
