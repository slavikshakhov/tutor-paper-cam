import type { InkColor, TextSegment } from '../types/whiteboard';

/**
 * Joins all text segments into a single plain-text string.
 */
export function segmentsToPlainText(segments: readonly TextSegment[]): string {
  return segments.map((seg) => seg.text).join('');
}

/**
 * Merges adjacent segments with identical colors and drops empty segments.
 */
export function normalizeSegments(segments: readonly TextSegment[]): TextSegment[] {
  const result: TextSegment[] = [];
  for (const seg of segments) {
    if (!seg.text) {
      continue;
    }
    const last = result[result.length - 1];
    if (last && last.color === seg.color) {
      last.text += seg.text;
    } else {
      result.push({ text: seg.text, color: seg.color });
    }
  }
  return result;
}

function sliceSegments(
  segments: readonly TextSegment[],
  start: number,
  end: number,
): TextSegment[] {
  if (end <= start) {
    return [];
  }

  const sliced: TextSegment[] = [];
  let cursor = 0;

  for (const seg of segments) {
    const segStart = cursor;
    const segEnd = cursor + seg.text.length;
    cursor = segEnd;

    if (segEnd <= start || segStart >= end) {
      continue;
    }

    const localStart = Math.max(0, start - segStart);
    const localEnd = Math.min(seg.text.length, end - segStart);
    const text = seg.text.slice(localStart, localEnd);
    if (text) {
      sliced.push({ text, color: seg.color });
    }
  }

  return sliced;
}

/**
 * Applies a plain-text edit (diffing prevText -> nextText) while preserving
 * the colors of untouched segments and painting newly inserted text with activeColor.
 */
export function applyTextEditToSegments(
  segments: readonly TextSegment[],
  prevText: string,
  nextText: string,
  activeColor: InkColor,
): TextSegment[] {
  let prefixLen = 0;
  const minLen = Math.min(prevText.length, nextText.length);
  while (prefixLen < minLen && prevText[prefixLen] === nextText[prefixLen]) {
    prefixLen += 1;
  }

  let suffixLen = 0;
  while (
    suffixLen < prevText.length - prefixLen &&
    suffixLen < nextText.length - prefixLen &&
    prevText[prevText.length - 1 - suffixLen] ===
      nextText[nextText.length - 1 - suffixLen]
  ) {
    suffixLen += 1;
  }

  const insertedText = nextText.slice(prefixLen, nextText.length - suffixLen);
  const before = sliceSegments(segments, 0, prefixLen);
  const after = sliceSegments(
    segments,
    prevText.length - suffixLen,
    prevText.length,
  );

  const combined: TextSegment[] = [...before];
  if (insertedText) {
    combined.push({ text: insertedText, color: activeColor });
  }
  combined.push(...after);

  return normalizeSegments(combined);
}

/**
 * Recolors a highlighted character range [start, end) to targetColor.
 */
export function recolorSegmentRange(
  segments: readonly TextSegment[],
  start: number,
  end: number,
  targetColor: InkColor,
): TextSegment[] {
  const plainLength = segmentsToPlainText(segments).length;
  const clampedStart = Math.max(0, Math.min(plainLength, start));
  const clampedEnd = Math.max(clampedStart, Math.min(plainLength, end));

  if (clampedEnd <= clampedStart) {
    return normalizeSegments(segments);
  }

  const before = sliceSegments(segments, 0, clampedStart);
  const middle = sliceSegments(segments, clampedStart, clampedEnd).map(
    (seg) => ({
      text: seg.text,
      color: targetColor,
    }),
  );
  const after = sliceSegments(segments, clampedEnd, plainLength);

  return normalizeSegments([...before, ...middle, ...after]);
}
