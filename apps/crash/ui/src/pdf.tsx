// crash-ui — PDFs drawn by pdf.js (pdfjs-dist), loaded the first time one is shown (its own chunk, and its worker
// from the app's own origin: the window's policy lets scripts and workers come from 'self' only). A PDF is a
// stranger's file: pdf.js reads it in its worker and draws it on a canvas; nothing in it runs (no eval, no scripting:
// pdf.js's sandbox for a PDF's own JavaScript is never loaded), and it fetches nothing (the bytes are handed over).
//
//   PdfStill   its first page, small: a tile's picture
//   PdfPages   every page, one under another, each drawn as it comes near: the viewer's

import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';

type Lib = typeof import('pdfjs-dist');
let lib: Promise<Lib> | null = null;

function pdfjs(): Promise<Lib> {
  lib ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([m, worker]) => {
    m.GlobalWorkerOptions.workerSrc = worker.default;
    return m;
  });
  return lib;
}

/** Open a PDF from its bytes (a copy is handed to the worker). */
async function open(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  const m = await pdfjs();
  return m.getDocument({ data: bytes.slice(), isEvalSupported: false, enableXfa: false, useSystemFonts: true }).promise;
}

/** Draw page `n` on the canvas, `width` CSS pixels wide, sharp on this screen. */
async function draw(doc: PDFDocumentProxy, n: number, canvas: HTMLCanvasElement, width: number): Promise<void> {
  const page = await doc.getPage(n);
  const plain = page.getViewport({ scale: 1 });
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  const view = page.getViewport({ scale: (width / plain.width) * ratio });
  canvas.width = Math.floor(view.width);
  canvas.height = Math.floor(view.height);
  canvas.style.width = `${Math.floor(view.width / ratio)}px`;
  canvas.style.height = `${Math.floor(view.height / ratio)}px`;
  await page.render({ canvasContext: canvas.getContext('2d')!, viewport: view }).promise;
  page.cleanup();
}

/** A PDF's document from its bytes, closed when it is no longer shown; `failed` when pdf.js can't read it. */
function useDocument(bytes: Uint8Array | null): { doc: PDFDocumentProxy | null; failed: boolean } {
  const [state, setState] = useState<{ from: Uint8Array; doc: PDFDocumentProxy | null; failed: boolean } | null>(null);
  useEffect(() => {
    if (!bytes) return;
    let done = false;
    let opened: PDFDocumentProxy | null = null;
    open(bytes).then((doc) => {
      opened = doc;
      if (done) void doc.destroy();
      else setState({ from: bytes, doc, failed: false });
    }, () => {
      if (!done) setState({ from: bytes, doc: null, failed: true });
    });
    return () => {
      done = true;
      if (opened) void opened.destroy();
    };
  }, [bytes]);
  return state && state.from === bytes ? { doc: state.doc, failed: state.failed } : { doc: null, failed: false };
}

/** A PDF's first page, `width` wide; `onDrawn` once it is. */
export function PdfStill({ bytes, width, className, onDrawn }: { bytes: Uint8Array; width: number; className?: string; onDrawn?: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { doc } = useDocument(bytes);
  const told = useRef(onDrawn);
  useEffect(() => { told.current = onDrawn; }, [onDrawn]);
  useEffect(() => {
    if (!doc || !canvas.current) return;
    draw(doc, 1, canvas.current, width).then(() => told.current?.(), () => {});
  }, [doc, width]);
  return <canvas ref={canvas} className={className} aria-hidden="true" />;
}

/** One page, drawn once it comes near where the pages scroll. */
function Page({ doc, n, width }: { doc: PDFDocumentProxy; n: number; width: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(n === 1);
  useEffect(() => {
    const node = canvas.current;
    if (near || !node) return;
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setNear(true);
    }, { root: node.closest('.cr-pdf'), rootMargin: '100% 0px' });
    seen.observe(node);
    return () => seen.disconnect();
  }, [near]);
  useEffect(() => {
    if (near && canvas.current) void draw(doc, n, canvas.current, width).catch(() => {});
  }, [near, doc, n, width]);
  return <canvas ref={canvas} className="cr-pdf__page" aria-label={`Page ${n}`} style={near ? undefined : { width, height: width * 1.3 }} />;
}

/** Every page of a PDF, one under another, scrolled through; how many it has, said above them. */
export function PdfPages({ bytes, width }: { bytes: Uint8Array; width: number }) {
  const { doc, failed } = useDocument(bytes);
  if (failed) return <p className="cr-dim">This PDF can't be read here. Open it to see it.</p>;
  if (!doc) return null;
  return (
    <div className="cr-pdf">
      <p className="cr-dim cr-pdf__count">{doc.numPages === 1 ? '1 page' : `${doc.numPages} pages`}</p>
      {Array.from({ length: doc.numPages }, (_, i) => <Page key={i} doc={doc} n={i + 1} width={width} />)}
    </div>
  );
}
