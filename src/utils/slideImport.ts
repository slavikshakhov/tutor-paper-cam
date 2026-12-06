import html2canvas from 'html2canvas';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { SlideItem } from '../types/whiteboard';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

const PDF_RENDER_SCALE = 2.0;
const DOCX_CONTAINER_WIDTH = 1280;
const DOCX_CAPTURE_SCALE = 1.5;
const DOCX_SLIDE_ASPECT_HEIGHT = 720;

export const PAGES_EXPORT_TIP =
  'This Apple Pages file does not contain an embedded PDF preview. In Pages, choose File → Export To → PDF and upload the PDF.';

export interface SlideImportResult {
  slides: SlideItem[];
  notices: string[];
}

function generateSlideId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `slide-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error(`Unable to read ${file.name}`));
      }
    };
    reader.onerror = () =>
      reject(reader.error ?? new Error(`Unable to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode image file.'));
    img.src = src;
  });
}

async function flattenImageToWhitePng(file: File): Promise<string> {
  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await loadImageElement(rawDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, img.naturalWidth);
  canvas.height = Math.max(1, img.naturalHeight);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return rawDataUrl;
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);
  return canvas.toDataURL('image/png');
}

function isPdfFile(file: File): boolean {
  return (
    file.type === 'application/pdf' ||
    file.name.toLowerCase().endsWith('.pdf')
  );
}

function isDocxFile(file: File): boolean {
  return (
    file.type ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    file.name.toLowerCase().endsWith('.docx')
  );
}

function isPagesFile(file: File): boolean {
  return file.name.toLowerCase().endsWith('.pages');
}

function isImageFile(file: File): boolean {
  if (file.type.startsWith('image/')) {
    return true;
  }
  const lower = file.name.toLowerCase();
  return (
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.webp')
  );
}

export function isSupportedSlideFile(file: File): boolean {
  return (
    isImageFile(file) ||
    isPdfFile(file) ||
    isDocxFile(file) ||
    isPagesFile(file)
  );
}

async function renderPdfBufferToSlides(
  buffer: ArrayBuffer,
  titlePrefix: string,
): Promise<SlideItem[]> {
  const loadingTask = pdfjsLib.getDocument({ data: buffer });
  const pdf = await loadingTask.promise;
  const slides: SlideItem[] = [];

  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      try {
        const viewport = page.getViewport({ scale: PDF_RENDER_SCALE });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          continue;
        }

        // Fill solid #FFFFFF background so transparent PDFs never render black.
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({
          canvasContext: ctx,
          viewport,
        }).promise;

        slides.push({
          id: generateSlideId(),
          imageDataUrl: canvas.toDataURL('image/png'),
          title: `${titlePrefix} - Page ${pageNumber}`,
        });
      } finally {
        page.cleanup();
      }
    }
  } finally {
    await pdf.destroy();
  }

  return slides;
}

async function renderDocxToSlides(file: File): Promise<SlideItem[]> {
  const arrayBuffer = await file.arrayBuffer();
  const { value: html } = await mammoth.convertToHtml({ arrayBuffer });

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-99999px';
  container.style.top = '0';
  container.style.width = `${DOCX_CONTAINER_WIDTH}px`;
  container.style.padding = '48px 64px';
  container.style.backgroundColor = '#ffffff';
  container.style.color = '#111111';
  container.style.fontFamily =
    '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  container.style.fontSize = '24px';
  container.style.lineHeight = '1.5';
  container.style.boxSizing = 'border-box';
  container.innerHTML = html || '<p></p>';

  // Style tables and images inside the offscreen document cleanly.
  const styleEl = document.createElement('style');
  styleEl.textContent = `
    h1 { font-size: 40px; margin: 0 0 18px; color: #0f172a; }
    h2 { font-size: 32px; margin: 22px 0 14px; color: #0f172a; }
    h3 { font-size: 26px; margin: 18px 0 10px; color: #1e293b; }
    p { margin: 0 0 14px; }
    ul, ol { margin: 0 0 16px; padding-left: 32px; }
    li { margin-bottom: 6px; }
    table { border-collapse: collapse; width: 100%; margin: 16px 0; }
    th, td { border: 1px solid #cbd5e1; padding: 10px 12px; text-align: left; }
    img { max-width: 100%; height: auto; }
  `;
  container.prepend(styleEl);
  document.body.appendChild(container);

  try {
    const capturedCanvas = await html2canvas(container, {
      scale: DOCX_CAPTURE_SCALE,
      backgroundColor: '#ffffff',
      width: DOCX_CONTAINER_WIDTH,
      windowWidth: DOCX_CONTAINER_WIDTH,
    });

    const sliceWidth = capturedCanvas.width;
    const sliceHeight = Math.max(
      1,
      Math.round((sliceWidth * DOCX_SLIDE_ASPECT_HEIGHT) / DOCX_CONTAINER_WIDTH),
    );
    const totalSlices = Math.max(
      1,
      Math.ceil(capturedCanvas.height / sliceHeight),
    );
    const slides: SlideItem[] = [];

    for (let i = 0; i < totalSlices; i += 1) {
      const srcY = i * sliceHeight;
      const copyH = Math.min(sliceHeight, capturedCanvas.height - srcY);
      if (copyH <= 0) {
        continue;
      }

      const sliceCanvas = document.createElement('canvas');
      sliceCanvas.width = sliceWidth;
      sliceCanvas.height = sliceHeight;
      const sliceCtx = sliceCanvas.getContext('2d');
      if (!sliceCtx) {
        continue;
      }

      sliceCtx.fillStyle = '#ffffff';
      sliceCtx.fillRect(0, 0, sliceWidth, sliceHeight);
      sliceCtx.drawImage(
        capturedCanvas,
        0,
        srcY,
        sliceWidth,
        copyH,
        0,
        0,
        sliceWidth,
        copyH,
      );

      slides.push({
        id: generateSlideId(),
        imageDataUrl: sliceCanvas.toDataURL('image/png'),
        title: `${file.name} - Page ${i + 1}`,
      });
    }

    return slides;
  } finally {
    document.body.removeChild(container);
  }
}

async function renderImageBytesToWhitePng(
  bytes: Uint8Array,
  mimeType: string,
): Promise<string> {
  const blob = new Blob([bytes], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await loadImageElement(objectUrl);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, img.naturalWidth);
    canvas.height = Math.max(1, img.naturalHeight);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable.');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function renderPagesToSlides(
  file: File,
): Promise<{ slides: SlideItem[]; notice?: string }> {
  try {
    const arrayBuffer = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(arrayBuffer);
    const entries = Object.values(zip.files).filter((entry) => !entry.dir);

    const pdfEntry =
      entries.find((entry) => {
        const lower = entry.name.toLowerCase();
        return (
          lower === 'quicklook/preview.pdf' ||
          lower.endsWith('/quicklook/preview.pdf') ||
          lower === 'preview.pdf'
        );
      }) ??
      entries.find((entry) => entry.name.toLowerCase().endsWith('.pdf'));

    if (pdfEntry) {
      const pdfBuffer = await pdfEntry.async('arraybuffer');
      const slides = await renderPdfBufferToSlides(pdfBuffer, file.name);
      if (slides.length > 0) {
        return { slides };
      }
    }

    const previewImgEntry = entries.find((entry) => {
      const lower = entry.name.toLowerCase();
      return (
        lower === 'quicklook/thumbnail.jpg' ||
        lower.endsWith('/quicklook/thumbnail.jpg') ||
        lower === 'quicklook/preview.jpg' ||
        lower.endsWith('/quicklook/preview.jpg') ||
        lower === 'quicklook/thumbnail.png' ||
        lower.endsWith('/quicklook/thumbnail.png')
      );
    });

    if (previewImgEntry) {
      const bytes = await previewImgEntry.async('uint8array');
      const lowerName = previewImgEntry.name.toLowerCase();
      const mimeType = lowerName.endsWith('.png') ? 'image/png' : 'image/jpeg';
      const imageDataUrl = await renderImageBytesToWhitePng(bytes, mimeType);
      return {
        slides: [
          {
            id: generateSlideId(),
            imageDataUrl,
            title: `${file.name} - Preview`,
          },
        ],
      };
    }

    return { slides: [], notice: PAGES_EXPORT_TIP };
  } catch {
    return { slides: [], notice: PAGES_EXPORT_TIP };
  }
}

export async function importSlideFiles(
  fileList: FileList | readonly File[],
): Promise<SlideImportResult> {
  const files = Array.from(fileList).filter(isSupportedSlideFile);
  const slides: SlideItem[] = [];
  const notices: string[] = [];

  for (const file of files) {
    if (isPdfFile(file)) {
      const buffer = await file.arrayBuffer();
      const pdfSlides = await renderPdfBufferToSlides(buffer, file.name);
      slides.push(...pdfSlides);
    } else if (isDocxFile(file)) {
      const docxSlides = await renderDocxToSlides(file);
      slides.push(...docxSlides);
    } else if (isPagesFile(file)) {
      const result = await renderPagesToSlides(file);
      slides.push(...result.slides);
      if (result.notice && !notices.includes(result.notice)) {
        notices.push(result.notice);
      }
    } else {
      const imageDataUrl = await flattenImageToWhitePng(file);
      slides.push({
        id: generateSlideId(),
        imageDataUrl,
        title: file.name.replace(/\.[^.]+$/, ''),
      });
    }
  }

  return { slides, notices };
}

export function createSlideFromDataUrl(
  imageDataUrl: string,
  title: string,
): SlideItem {
  return {
    id: generateSlideId(),
    imageDataUrl,
    title,
  };
}
