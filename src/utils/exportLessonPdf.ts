import { jsPDF } from 'jspdf';
import type { SlideItem, TextBoxAnnotation } from '../types/whiteboard';
import { renderTextAnnotationsToCanvas } from './imageProcessing';

interface SaveFilePickerAcceptType {
  description?: string;
  accept: Record<string, string[]>;
}

interface SaveFilePickerOptions {
  suggestedName?: string;
  types?: SaveFilePickerAcceptType[];
}

interface WritableFileStreamLike {
  write: (data: Blob) => Promise<void>;
  close: () => Promise<void>;
}

interface FileHandleLike {
  name?: string;
  createWritable: () => Promise<WritableFileStreamLike>;
}

interface WindowWithSaveFilePicker extends Window {
  showSaveFilePicker?: (
    options?: SaveFilePickerOptions,
  ) => Promise<FileHandleLike>;
}

export type ExportLessonPdfResult =
  | { status: 'saved'; filename: string }
  | { status: 'cancelled' };

function loadSlideImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load slide image.'));
    img.src = src;
  });
}

export function sanitizePdfFilename(rawName: string): string {
  const fallback = `Lesson-${new Date().toISOString().slice(0, 10)}`;
  const cleaned = rawName
    .replace(/[/\\?%*:|"<>]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

  const base = cleaned || fallback;
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof DOMException
      ? error.name === 'AbortError'
      : typeof error === 'object' &&
        error !== null &&
        'name' in error &&
        (error as { name?: unknown }).name === 'AbortError'
  );
}

async function buildLessonPdfDocument(
  slides: readonly SlideItem[],
  slideTextBoxesById: Readonly<Record<string, readonly TextBoxAnnotation[]>>,
): Promise<jsPDF> {
  let doc: jsPDF | null = null;

  for (let i = 0; i < slides.length; i += 1) {
    const slide = slides[i];
    const img = await loadSlideImage(slide.imageDataUrl);
    const width = Math.max(1, img.naturalWidth);
    const height = Math.max(1, img.naturalHeight);
    const orientation = width >= height ? 'landscape' : 'portrait';

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const boxes = slideTextBoxesById[slide.id] ?? [];
    if (boxes.length > 0) {
      renderTextAnnotationsToCanvas(ctx, width, height, boxes);
    }

    const pageDataUrl = canvas.toDataURL('image/jpeg', 0.92);

    if (!doc) {
      doc = new jsPDF({
        orientation,
        unit: 'px',
        format: [width, height],
        hotfixes: ['px_scaling'],
      });
    } else {
      doc.addPage([width, height], orientation);
    }

    doc.addImage(pageDataUrl, 'JPEG', 0, 0, width, height);
  }

  if (!doc) {
    throw new Error('No slides were rendered.');
  }

  return doc;
}

/**
 * Exports all slides (composited with per-slide typed text boxes at full resolution)
 * into a multi-page PDF. Uses window.showSaveFilePicker when available for native
 * Save As folder + filename selection, or falls back to filename prompt + doc.save().
 */
export async function exportLessonPdf(
  slides: readonly SlideItem[],
  slideTextBoxesById: Readonly<Record<string, readonly TextBoxAnnotation[]>>,
  defaultName = `Lesson-${new Date().toISOString().slice(0, 10)}`,
): Promise<ExportLessonPdfResult> {
  if (slides.length === 0) {
    throw new Error('Cannot export an empty slide deck.');
  }

  const suggestedName = sanitizePdfFilename(defaultName);
  const pickerWindow = window as WindowWithSaveFilePicker;

  if (
    'showSaveFilePicker' in window &&
    typeof pickerWindow.showSaveFilePicker === 'function'
  ) {
    let handle: FileHandleLike;
    try {
      handle = await pickerWindow.showSaveFilePicker({
        suggestedName,
        types: [
          {
            description: 'PDF Document',
            accept: { 'application/pdf': ['.pdf'] },
          },
        ],
      });
    } catch (error) {
      if (isAbortError(error)) {
        return { status: 'cancelled' };
      }
      throw error;
    }

    const doc = await buildLessonPdfDocument(slides, slideTextBoxesById);
    const pdfBlob = doc.output('blob');
    const writable = await handle.createWritable();
    try {
      await writable.write(pdfBlob);
    } finally {
      await writable.close();
    }

    return {
      status: 'saved',
      filename: handle.name || suggestedName,
    };
  }

  const input = window.prompt('Enter lesson PDF filename:', suggestedName);
  if (input === null) {
    return { status: 'cancelled' };
  }

  const finalFilename = sanitizePdfFilename(input);
  const doc = await buildLessonPdfDocument(slides, slideTextBoxesById);
  doc.save(finalFilename);
  return { status: 'saved', filename: finalFilename };
}
