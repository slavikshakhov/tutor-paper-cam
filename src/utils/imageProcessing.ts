import type { CV, Mat, MatVector } from '@techstark/opencv-js';
import {
  TEXT_BOX_FONT_SIZES,
  VIRTUAL_INK_PALETTE,
  type ColorMode,
  type CornerPoints,
  type InkColor,
  type ProcessingSettings,
  type RevealRect,
  type RotationAngle,
  type TextAlignment,
  type TextBoxAnnotation,
  type TextSegment,
  type VirtualInkColor,
} from '../types/whiteboard';

const CORNER_EPSILON = 1e-4;
const WARP_INSET_RATIO = 0.015;
const TARGET_WARP_WIDTH = 1280;
const TARGET_WARP_HEIGHT = 720;
const DILATE_KERNEL_SIZE = 7;
const MEDIAN_BLUR_SIZE = 21;
const CONTRAST_ALPHA = 2.1;
const CONTRAST_BETA = -10;
const PAPER_WHITE_THRESHOLD = 248;
const ERODE_ACTIVATION_THRESHOLD = 35;
const STABILITY_FRAME_THRESHOLD = 6;
const CLEAR_FRAME_THRESHOLD = 10;
const SHIFT_SEARCH_RADIUS_PX = 12;
const SHIFT_TEMPLATE_MARGIN_PX = 32;
const SHIFT_MIN_PIXELS = 100;
const SHIFT_MIN_CORRELATION = 0.35;
const MOTION_DIFF_THRESHOLD = 20;
const GLOBAL_MOTION_FREEZE_RATIO = 0.015;
const MAX_INK_BLOB_AREA = 3500;
const EDGE_ANCHOR_MARGIN_PX = 4;
const EDGE_TEXT_MAX_BOX_DIM = 90;
const EDGE_TEXT_MAX_AREA = 1500;
const DEFAULT_EDGE_TRIM_PERCENT = 4.5;
const HORIZONTAL_TO_VERTICAL_MARGIN_RATIO = 0.6;
const OCCUPIED_GUARD_KERNEL_SIZE = 7;
const ADAPTIVE_BLOCK_SIZE = 41;
const CLAHE_CLIP_LIMIT = 2.0;
const CLAHE_TILE_SIZE = 8;

function isDefaultCorners(corners: CornerPoints): boolean {
  const [tl, tr, br, bl] = corners;
  return (
    Math.abs(tl.x) < CORNER_EPSILON &&
    Math.abs(tl.y) < CORNER_EPSILON &&
    Math.abs(tr.x - 1) < CORNER_EPSILON &&
    Math.abs(tr.y) < CORNER_EPSILON &&
    Math.abs(br.x - 1) < CORNER_EPSILON &&
    Math.abs(br.y - 1) < CORNER_EPSILON &&
    Math.abs(bl.x) < CORNER_EPSILON &&
    Math.abs(bl.y - 1) < CORNER_EPSILON
  );
}

/**
 * Applies a 4-point perspective warp to map the calibrated paper quad
 * to a 1280x720 output frame, slightly overscanning (~1.5%)
 * so dark desk borders at paper edges are cropped out.
 */
export function applyPerspectiveWarp(
  cv: CV,
  src: Mat,
  corners: CornerPoints,
): Mat {
  const srcWidth = src.cols;
  const srcHeight = src.rows;
  const dstWidth = TARGET_WARP_WIDTH;
  const dstHeight = TARGET_WARP_HEIGHT;

  if (isDefaultCorners(corners)) {
    if (srcWidth === dstWidth && srcHeight === dstHeight) {
      return src.clone();
    }
    const resized = new cv.Mat();
    try {
      cv.resize(
        src,
        resized,
        new cv.Size(dstWidth, dstHeight),
        0,
        0,
        cv.INTER_LINEAR,
      );
      return resized;
    } catch (error) {
      resized.delete();
      throw error;
    }
  }

  const insetX = dstWidth * WARP_INSET_RATIO;
  const insetY = dstHeight * WARP_INSET_RATIO;
  const [tl, tr, br, bl] = corners;

  const dst = new cv.Mat();
  let srcTri: Mat | null = null;
  let dstTri: Mat | null = null;
  let transformMatrix: Mat | null = null;

  try {
    srcTri = cv.matFromArray(4, 1, cv.CV_32FC2, [
      tl.x * srcWidth,
      tl.y * srcHeight,
      tr.x * srcWidth,
      tr.y * srcHeight,
      br.x * srcWidth,
      br.y * srcHeight,
      bl.x * srcWidth,
      bl.y * srcHeight,
    ]);

    dstTri = cv.matFromArray(4, 1, cv.CV_32FC2, [
      -insetX,
      -insetY,
      dstWidth + insetX,
      -insetY,
      dstWidth + insetX,
      dstHeight + insetY,
      -insetX,
      dstHeight + insetY,
    ]);

    transformMatrix = cv.getPerspectiveTransform(srcTri, dstTri);
    cv.warpPerspective(
      src,
      dst,
      transformMatrix,
      new cv.Size(dstWidth, dstHeight),
      cv.INTER_LINEAR,
      cv.BORDER_CONSTANT,
      new cv.Scalar(255, 255, 255, 255),
    );

    return dst;
  } catch (error) {
    dst.delete();
    throw error;
  } finally {
    srcTri?.delete();
    dstTri?.delete();
    transformMatrix?.delete();
  }
}

/**
 * Builds a 256-entry levels LUT that clips light shadows/sun streaks above
 * the white point to pure #FFFFFF and stretches/gamma-boosts gray ink toward #000000.
 */
function buildLevelsLutArray(inkStrength: number): number[] {
  const clamped = Math.min(100, Math.max(0, inkStrength));
  const tStrength = clamped / 100;

  const whitePoint = Math.round(225 - tStrength * 20);
  const blackPoint = Math.round(tStrength * 145);
  const gamma = 1.0 + tStrength * 1.4;
  const range = Math.max(1, whitePoint - blackPoint);

  const lut = new Array<number>(256);
  for (let i = 0; i < 256; i += 1) {
    if (i >= whitePoint) {
      lut[i] = 255;
    } else if (i <= blackPoint) {
      lut[i] = 0;
    } else {
      const normalized = (i - blackPoint) / range;
      lut[i] = Math.round(255 * Math.pow(normalized, gamma));
    }
  }
  return lut;
}

/**
 * Builds a clean white-background ink mask (0 = ink, 255 = paper):
 * 1. Smooths paper grain with a 3x3 medianBlur before CLAHE + adaptiveThreshold.
 * 2. Thresholds with cv.adaptiveThreshold (blockSize 41, C 22..16 via inkStrength, THRESH_BINARY).
 * 3. Filters out tiny 1-3 px isolated noise specks via connectedComponentsWithStats.
 * 4. Applies cv.erode (3x3 ellipse) only when lineThickness > 0; skips when 0.
 */
function buildBinaryInkMask(
  cv: CV,
  gray: Mat,
  output: Mat,
  inkStrength: number,
  lineThickness: number,
): void {
  const clampedStrength = Math.min(100, Math.max(0, inkStrength));
  const adaptiveC = Math.round(22 - (clampedStrength / 100) * 6);
  const clampedThickness = Math.min(100, Math.max(0, lineThickness));

  let smoothedGray: Mat | null = null;
  let clahe: InstanceType<CV['CLAHE']> | null = null;
  let claheOut: Mat | null = null;
  let thresholded: Mat | null = null;
  let fgMask: Mat | null = null;
  let labels: Mat | null = null;
  let stats: Mat | null = null;
  let centroids: Mat | null = null;
  let erodeKernel: Mat | null = null;

  try {
    smoothedGray = new cv.Mat();
    cv.medianBlur(gray, smoothedGray, 3);

    clahe = new cv.CLAHE(
      CLAHE_CLIP_LIMIT,
      new cv.Size(CLAHE_TILE_SIZE, CLAHE_TILE_SIZE),
    );
    claheOut = new cv.Mat();
    thresholded = new cv.Mat();

    clahe.apply(smoothedGray, claheOut);
    cv.adaptiveThreshold(
      claheOut,
      thresholded,
      255,
      cv.ADAPTIVE_THRESH_GAUSSIAN_C,
      cv.THRESH_BINARY,
      ADAPTIVE_BLOCK_SIZE,
      adaptiveC,
    );

    // Filter out tiny 1-3 px isolated noise specks without thinning pen strokes.
    fgMask = new cv.Mat();
    labels = new cv.Mat();
    stats = new cv.Mat();
    centroids = new cv.Mat();
    cv.threshold(thresholded, fgMask, 127, 255, cv.THRESH_BINARY_INV);
    const numLabels = cv.connectedComponentsWithStats(
      fgMask,
      labels,
      stats,
      centroids,
      8,
      cv.CV_32S,
    );

    const removeLabel = new Uint8Array(numLabels);
    const statsData = stats.data32S;
    for (let label = 1; label < numLabels; label += 1) {
      const area = statsData[label * 5 + cv.CC_STAT_AREA];
      if (area <= 3) {
        removeLabel[label] = 1;
      }
    }

    const labelsData = labels.data32S;
    const threshData = thresholded.data;
    const pixelCount = thresholded.rows * thresholded.cols;
    for (let i = 0; i < pixelCount; i += 1) {
      const label = labelsData[i];
      if (label > 0 && removeLabel[label] === 1) {
        threshData[i] = 255;
      }
    }

    if (clampedThickness <= 0) {
      thresholded.copyTo(output);
    } else {
      erodeKernel = cv.getStructuringElement(
        cv.MORPH_ELLIPSE,
        new cv.Size(3, 3),
      );
      cv.erode(thresholded, output, erodeKernel);
    }
  } finally {
    smoothedGray?.delete();
    clahe?.delete();
    claheOut?.delete();
    thresholded?.delete();
    fgMask?.delete();
    labels?.delete();
    stats?.delete();
    centroids?.delete();
    erodeKernel?.delete();
  }
}

/**
 * Applies morphological stroke thickness adjustment on a white-paper channel (255 = paper, 0 = ink).
 */
function applyLineThickness(
  cv: CV,
  channel: Mat,
  output: Mat,
  lineThickness: number,
): void {
  const clamped = Math.min(5, Math.max(1, Math.round(lineThickness)));

  let gapKernel: Mat | null = null;
  let gapClosed: Mat | null = null;
  let thicknessKernel: Mat | null = null;

  try {
    gapKernel = cv.getStructuringElement(
      cv.MORPH_ELLIPSE,
      new cv.Size(3, 3),
    );
    gapClosed = new cv.Mat();
    cv.morphologyEx(channel, gapClosed, cv.MORPH_OPEN, gapKernel);

    if (clamped === 1) {
      gapClosed.copyTo(output);
    } else {
      const kernelSize = Math.min(4, Math.max(2, clamped));
      thicknessKernel = cv.Mat.ones(kernelSize, kernelSize, cv.CV_8U);
      cv.erode(gapClosed, output, thicknessKernel);
    }
  } finally {
    gapKernel?.delete();
    gapClosed?.delete();
    thicknessKernel?.delete();
  }
}

/**
 * Estimates local paper illumination via morphological dilation + median blur,
 * subtracts it from the brightness channel, applies a levels/gamma curve,
 * and adjusts stroke thickness.
 */
function enhanceBrightnessChannel(
  cv: CV,
  channel: Mat,
  output: Mat,
  inkStrength: number,
  lineThickness: number,
): void {
  let kernel: Mat | null = null;
  let dilated: Mat | null = null;
  let background: Mat | null = null;
  let diff: Mat | null = null;
  let boosted: Mat | null = null;
  let inverted: Mat | null = null;
  let lutMat: Mat | null = null;
  let leveled: Mat | null = null;
  let erodeKernel: Mat | null = null;
  let eroded: Mat | null = null;
  let blended: Mat | null = null;

  try {
    kernel = cv.getStructuringElement(
      cv.MORPH_RECT,
      new cv.Size(DILATE_KERNEL_SIZE, DILATE_KERNEL_SIZE),
    );
    dilated = new cv.Mat();
    background = new cv.Mat();
    diff = new cv.Mat();
    boosted = new cv.Mat();
    inverted = new cv.Mat();
    leveled = new cv.Mat();
    blended = new cv.Mat();

    cv.dilate(channel, dilated, kernel);
    cv.medianBlur(dilated, background, MEDIAN_BLUR_SIZE);
    cv.absdiff(channel, background, diff);

    diff.convertTo(boosted, cv.CV_8U, CONTRAST_ALPHA, CONTRAST_BETA);
    cv.bitwise_not(boosted, inverted);

    const lutValues = buildLevelsLutArray(inkStrength);
    lutMat = cv.matFromArray(1, 256, cv.CV_8U, lutValues);
    cv.LUT(inverted, lutMat, leveled);

    const clampedStrength = Math.min(100, Math.max(0, inkStrength));
    if (clampedStrength >= ERODE_ACTIVATION_THRESHOLD) {
      erodeKernel = cv.Mat.ones(2, 2, cv.CV_8U);
      eroded = new cv.Mat();
      cv.erode(leveled, eroded, erodeKernel);

      const erodeWeight = Math.min(
        1,
        (clampedStrength - ERODE_ACTIVATION_THRESHOLD) /
          (100 - ERODE_ACTIVATION_THRESHOLD),
      );
      cv.addWeighted(
        leveled,
        1 - erodeWeight,
        eroded,
        erodeWeight,
        0,
        blended,
      );
    } else {
      leveled.copyTo(blended);
    }

    applyLineThickness(cv, blended, output, lineThickness);
  } finally {
    kernel?.delete();
    dilated?.delete();
    background?.delete();
    diff?.delete();
    boosted?.delete();
    inverted?.delete();
    lutMat?.delete();
    leveled?.delete();
    erodeKernel?.delete();
    eroded?.delete();
    blended?.delete();
  }
}

/**
 * Removes desk shadows and uneven lighting to produce pure #FFFFFF paper with crisp ink.
 * - 'bw': grayscale luminance enhancement.
 * - 'color': HSV V-channel-only enhancement so physical red/blue/green pens stay vibrant.
 */
export function removeShadowsAndEnhance(
  cv: CV,
  src: Mat,
  colorMode: ColorMode,
  inkStrength = 65,
  lineThickness = 2,
): Mat {
  const dst = new cv.Mat();

  if (colorMode === 'bw') {
    let gray: Mat | null = null;
    let enhanced: Mat | null = null;

    try {
      gray = new cv.Mat();
      enhanced = new cv.Mat();

      cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
      enhanceBrightnessChannel(cv, gray, enhanced, inkStrength, lineThickness);
      cv.cvtColor(enhanced, dst, cv.COLOR_GRAY2RGBA);
      return dst;
    } catch (error) {
      dst.delete();
      throw error;
    } finally {
      gray?.delete();
      enhanced?.delete();
    }
  }

  let bgr: Mat | null = null;
  let hsv: Mat | null = null;
  let hsvPlanes: MatVector | null = null;
  let hChannel: Mat | null = null;
  let sChannel: Mat | null = null;
  let vChannel: Mat | null = null;
  let enhancedV: Mat | null = null;
  let paperMask: Mat | null = null;
  let mergedHsv: Mat | null = null;
  let enhancedBgr: Mat | null = null;

  try {
    bgr = new cv.Mat();
    hsv = new cv.Mat();
    hsvPlanes = new cv.MatVector();
    enhancedV = new cv.Mat();
    paperMask = new cv.Mat();
    mergedHsv = new cv.Mat();
    enhancedBgr = new cv.Mat();

    cv.cvtColor(src, bgr, cv.COLOR_RGBA2BGR);
    cv.cvtColor(bgr, hsv, cv.COLOR_BGR2HSV);
    cv.split(hsv, hsvPlanes);

    hChannel = hsvPlanes.get(0);
    sChannel = hsvPlanes.get(1);
    vChannel = hsvPlanes.get(2);

    enhanceBrightnessChannel(
      cv,
      vChannel,
      enhancedV,
      inkStrength,
      lineThickness,
    );

    cv.threshold(
      enhancedV,
      paperMask,
      PAPER_WHITE_THRESHOLD,
      255,
      cv.THRESH_BINARY,
    );
    sChannel.setTo(new cv.Scalar(0), paperMask);

    hsvPlanes.set(1, sChannel);
    hsvPlanes.set(2, enhancedV);
    cv.merge(hsvPlanes, mergedHsv);

    cv.cvtColor(mergedHsv, enhancedBgr, cv.COLOR_HSV2BGR);
    cv.cvtColor(enhancedBgr, dst, cv.COLOR_BGR2RGBA);
    return dst;
  } catch (error) {
    dst.delete();
    throw error;
  } finally {
    bgr?.delete();
    hsv?.delete();
    hChannel?.delete();
    sChannel?.delete();
    vChannel?.delete();
    hsvPlanes?.delete();
    enhancedV?.delete();
    paperMask?.delete();
    mergedHsv?.delete();
    enhancedBgr?.delete();
  }
}

function applyRotation(cv: CV, src: Mat, rotation: RotationAngle): Mat {
  if (rotation === 0) {
    return src.clone();
  }

  const rotated = new cv.Mat();
  try {
    if (rotation === 90) {
      cv.rotate(src, rotated, cv.ROTATE_90_CLOCKWISE);
    } else if (rotation === 180) {
      cv.rotate(src, rotated, cv.ROTATE_180);
    } else {
      cv.rotate(src, rotated, cv.ROTATE_90_COUNTERCLOCKWISE);
    }
    return rotated;
  } catch (error) {
    rotated.delete();
    throw error;
  }
}

function getSafeMarginRatios(edgeTrimPercent: number): {
  verticalRatio: number;
  horizontalRatio: number;
} {
  const clamped = Math.min(8, Math.max(0, edgeTrimPercent));
  const verticalRatio = clamped / 100;
  const horizontalRatio = verticalRatio * HORIZONTAL_TO_VERTICAL_MARGIN_RATIO;
  return { verticalRatio, horizontalRatio };
}

/**
 * Forces the outer safe margin on all four sides of an RGBA cv.Mat to pure #FFFFFF (255, 255, 255, 255).
 */
function applySafeEdgeMarginToRgbaMat(
  rgbaMat: Mat,
  edgeTrimPercent: number,
): void {
  const rows = rgbaMat.rows;
  const cols = rgbaMat.cols;
  if (rows <= 0 || cols <= 0) {
    return;
  }

  const { verticalRatio, horizontalRatio } =
    getSafeMarginRatios(edgeTrimPercent);
  const marginX = Math.min(
    Math.floor(cols / 2),
    Math.round(cols * horizontalRatio),
  );
  const marginY = Math.min(
    Math.floor(rows / 2),
    Math.round(rows * verticalRatio),
  );
  const data = rgbaMat.data;

  for (let y = 0; y < rows; y += 1) {
    const rowStart = y * cols * 4;
    if (y < marginY || y >= rows - marginY) {
      data.fill(255, rowStart, rowStart + cols * 4);
    } else {
      data.fill(255, rowStart, rowStart + marginX * 4);
      data.fill(255, rowStart + (cols - marginX) * 4, rowStart + cols * 4);
    }
  }
}

/**
 * Full whiteboard frame pipeline for physical color mode:
 * perspective warp -> 90°-step rotation -> shadow removal & levels -> safe white edge margin.
 */
export function processWhiteboardFrame(
  cv: CV,
  src: Mat,
  settings: ProcessingSettings,
): Mat {
  let warped: Mat | null = null;
  let oriented: Mat | null = null;

  try {
    warped = applyPerspectiveWarp(cv, src, settings.corners);
    oriented = applyRotation(cv, warped, settings.rotation);
    const enhanced = removeShadowsAndEnhance(
      cv,
      oriented,
      settings.colorMode,
      settings.inkStrength,
      settings.lineThickness,
    );
    applySafeEdgeMarginToRgbaMat(enhanced, settings.edgeTrimPercent);
    return enhanced;
  } finally {
    warped?.delete();
    oriented?.delete();
  }
}

export interface WarpedInkFrame {
  warpedGray: Mat;
  inkMask: Mat;
  handDetectRgba: Mat;
}

/**
 * Sets the outermost safe margin (4.5% top/bottom, 2.5% left/right at default)
 * of a single-channel grayscale/white-background mask to 255 (pure white).
 */
function suppressBorderMargin(
  singleChannelMat: Mat,
  edgeTrimPercent: number,
): void {
  const rows = singleChannelMat.rows;
  const cols = singleChannelMat.cols;
  const data = singleChannelMat.data;
  const { verticalRatio, horizontalRatio } =
    getSafeMarginRatios(edgeTrimPercent);
  const clampMarginY = Math.min(
    Math.floor(rows / 2),
    Math.round(rows * verticalRatio),
  );
  const clampMarginX = Math.min(
    Math.floor(cols / 2),
    Math.round(cols * horizontalRatio),
  );

  for (let y = 0; y < rows; y += 1) {
    const rowOffset = y * cols;
    if (y < clampMarginY || y >= rows - clampMarginY) {
      data.fill(255, rowOffset, rowOffset + cols);
    } else {
      data.fill(255, rowOffset, rowOffset + clampMarginX);
      data.fill(255, rowOffset + cols - clampMarginX, rowOffset + cols);
    }
  }
}

/**
 * Extracts the warped/oriented grayscale frame, binary CV_8UC1 ink mask
 * (255 = ink, 0 = paper) with border suppression, and a lightweight 480px-wide
 * RGBA mat for MediaPipe hand detection.
 */
export function extractEnhancedInkMask(
  cv: CV,
  src: Mat,
  settings: ProcessingSettings,
): WarpedInkFrame {
  let warped: Mat | null = null;
  let oriented: Mat | null = null;
  const warpedGray = new cv.Mat();
  const inkMask = new cv.Mat();
  const handDetectRgba = new cv.Mat();

  try {
    warped = applyPerspectiveWarp(cv, src, settings.corners);
    oriented = applyRotation(cv, warped, settings.rotation);

    cv.cvtColor(oriented, warpedGray, cv.COLOR_RGBA2GRAY);

    buildBinaryInkMask(
      cv,
      warpedGray,
      inkMask,
      settings.inkStrength,
      settings.lineThickness,
    );

    suppressBorderMargin(inkMask, settings.edgeTrimPercent);

    const detectW = Math.min(480, oriented.cols);
    const detectH = Math.max(
      1,
      Math.round((oriented.rows * detectW) / Math.max(1, oriented.cols)),
    );
    cv.resize(
      oriented,
      handDetectRgba,
      new cv.Size(detectW, detectH),
      0,
      0,
      cv.INTER_AREA,
    );

    return { warpedGray, inkMask, handDetectRgba };
  } catch (error) {
    warpedGray.delete();
    inkMask.delete();
    handDetectRgba.delete();
    throw error;
  } finally {
    warped?.delete();
    oriented?.delete();
  }
}

/**
 * Checks whether global frame motion exceeds 1.5% of pixels (e.g. a hand or pen moving),
 * and updates prevGrayMat with the current warpedGray frame.
 */
export function detectGlobalMotionFreeze(
  cv: CV,
  warpedGray: Mat,
  prevGrayMat: Mat | null,
): boolean {
  if (
    !prevGrayMat ||
    prevGrayMat.rows !== warpedGray.rows ||
    prevGrayMat.cols !== warpedGray.cols
  ) {
    return false;
  }

  let diff: Mat | null = null;
  let thresh: Mat | null = null;

  try {
    diff = new cv.Mat();
    thresh = new cv.Mat();

    cv.absdiff(warpedGray, prevGrayMat, diff);
    cv.threshold(
      diff,
      thresh,
      MOTION_DIFF_THRESHOLD,
      255,
      cv.THRESH_BINARY,
    );

    const changedPixels = cv.countNonZero(thresh);
    const totalPixels = warpedGray.rows * warpedGray.cols;
    return totalPixels > 0 && changedPixels / totalPixels > GLOBAL_MOTION_FREEZE_RATIO;
  } finally {
    diff?.delete();
    thresh?.delete();
  }
}

/**
 * Creates a pure #FFFFFF RGBA ImageData buffer for persistent virtual ink accumulation.
 */
export function createWhiteInkBuffer(width: number, height: number): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(255);
  return new ImageData(data, width, height);
}

/**
 * Forces all pixels within the safe edge margin (default 4.5% top/bottom, 2.5% left/right)
 * of the persistent ImageData buffer to pure #FFFFFF (255, 255, 255, 255)
 * and clears their stability/clear counters.
 */
export function applySafeEdgeMarginToBuffer(
  buffer: ImageData,
  stabilityMap?: Uint8Array | null,
  clearMap?: Uint8Array | null,
  edgeTrimPercent = DEFAULT_EDGE_TRIM_PERCENT,
): void {
  const cols = buffer.width;
  const rows = buffer.height;
  if (cols <= 0 || rows <= 0) {
    return;
  }

  const { verticalRatio, horizontalRatio } =
    getSafeMarginRatios(edgeTrimPercent);
  const marginX = Math.min(Math.floor(cols / 2), Math.round(cols * horizontalRatio));
  const marginY = Math.min(Math.floor(rows / 2), Math.round(rows * verticalRatio));
  const data = buffer.data;

  for (let y = 0; y < rows; y += 1) {
    const rowIdx = y * cols;
    const rowByteStart = rowIdx * 4;
    if (y < marginY || y >= rows - marginY) {
      data.fill(255, rowByteStart, rowByteStart + cols * 4);
      stabilityMap?.fill(0, rowIdx, rowIdx + cols);
      clearMap?.fill(0, rowIdx, rowIdx + cols);
    } else {
      data.fill(255, rowByteStart, rowByteStart + marginX * 4);
      data.fill(255, rowByteStart + (cols - marginX) * 4, rowByteStart + cols * 4);
      stabilityMap?.fill(0, rowIdx, rowIdx + marginX);
      stabilityMap?.fill(0, rowIdx + cols - marginX, rowIdx + cols);
      clearMap?.fill(0, rowIdx, rowIdx + marginX);
      clearMap?.fill(0, rowIdx + cols - marginX, rowIdx + cols);
    }
  }
}

/**
 * Resets an existing persistent ink buffer, stability map, and erasure hysteresis map.
 */
export function clearInkBuffer(
  buffer: ImageData,
  stabilityMap?: Uint8Array | null,
  clearMap?: Uint8Array | null,
): void {
  buffer.data.fill(255);
  if (stabilityMap) {
    stabilityMap.fill(0);
  }
  if (clearMap) {
    clearMap.fill(0);
  }
}

function populateOccupiedMaskFromBuffer(
  bufData: Uint8ClampedArray,
  occupiedMask: Mat,
  pixelCount: number,
): void {
  const occupiedData = occupiedMask.data;
  for (let i = 0; i < pixelCount; i += 1) {
    const offset = i * 4;
    occupiedData[i] =
      bufData[offset] !== 255 ||
      bufData[offset + 1] !== 255 ||
      bufData[offset + 2] !== 255
        ? 255
        : 0;
  }
}

function shiftUint8Grid(
  grid: Uint8Array,
  rows: number,
  cols: number,
  dx: number,
  dy: number,
): void {
  const copy = new Uint8Array(grid);
  grid.fill(0);
  for (let y = 0; y < rows; y += 1) {
    const srcY = y - dy;
    if (srcY < 0 || srcY >= rows) {
      continue;
    }
    for (let x = 0; x < cols; x += 1) {
      const srcX = x - dx;
      if (srcX >= 0 && srcX < cols) {
        grid[y * cols + x] = copy[srcY * cols + srcX];
      }
    }
  }
}

/**
 * Estimates small paper translation (±12px) between committed occupiedMask and current fgMask
 * using central cv.matchTemplate. When 1 <= hypot(dx, dy) <= 12, shifts persistentBuffer
 * via cv.warpAffine (filling exposed edges with #FFFFFF) along with stabilityMap and clearMap.
 */
function compensateMicroPaperShift(
  cv: CV,
  occupiedMask: Mat,
  fgMask: Mat,
  persistentBuffer: ImageData,
  stabilityMap: Uint8Array,
  clearMap: Uint8Array,
): boolean {
  const rows = fgMask.rows;
  const cols = fgMask.cols;
  if (
    rows <= SHIFT_TEMPLATE_MARGIN_PX * 2 + 16 ||
    cols <= SHIFT_TEMPLATE_MARGIN_PX * 2 + 16
  ) {
    return false;
  }

  if (
    cv.countNonZero(occupiedMask) < SHIFT_MIN_PIXELS ||
    cv.countNonZero(fgMask) < SHIFT_MIN_PIXELS
  ) {
    return false;
  }

  let templateRoi: Mat | null = null;
  let searchRoi: Mat | null = null;
  let matchResult: Mat | null = null;
  let bufMat: Mat | null = null;
  let shiftedBufMat: Mat | null = null;
  let warpMat: Mat | null = null;

  try {
    const m = SHIFT_TEMPLATE_MARGIN_PX;
    const r = SHIFT_SEARCH_RADIUS_PX;
    const tplW = cols - m * 2;
    const tplH = rows - m * 2;

    templateRoi = occupiedMask.roi(new cv.Rect(m, m, tplW, tplH));
    searchRoi = fgMask.roi(
      new cv.Rect(m - r, m - r, tplW + r * 2, tplH + r * 2),
    );
    matchResult = new cv.Mat();

    cv.matchTemplate(searchRoi, templateRoi, matchResult, cv.TM_CCORR_NORMED);
    const matchData = matchResult.data32F;
    const matchCols = matchResult.cols;
    const matchRows = matchResult.rows;
    let maxVal = -Infinity;
    let maxX = r;
    let maxY = r;

    for (let my = 0; my < matchRows; my += 1) {
      const rowOffset = my * matchCols;
      for (let mx = 0; mx < matchCols; mx += 1) {
        const val = matchData[rowOffset + mx];
        if (val > maxVal) {
          maxVal = val;
          maxX = mx;
          maxY = my;
        }
      }
    }

    const dx = Math.round(maxX - r);
    const dy = Math.round(maxY - r);
    const dist = Math.hypot(dx, dy);

    if (maxVal < SHIFT_MIN_CORRELATION || dist < 1 || dist > r) {
      return false;
    }

    bufMat = cv.matFromImageData(persistentBuffer);
    shiftedBufMat = new cv.Mat();
    warpMat = cv.matFromArray(2, 3, cv.CV_64FC1, [1, 0, dx, 0, 1, dy]);

    cv.warpAffine(
      bufMat,
      shiftedBufMat,
      warpMat,
      new cv.Size(cols, rows),
      cv.INTER_NEAREST,
      cv.BORDER_CONSTANT,
      new cv.Scalar(255, 255, 255, 255),
    );

    persistentBuffer.data.set(shiftedBufMat.data);
    shiftUint8Grid(stabilityMap, rows, cols, dx, dy);
    shiftUint8Grid(clearMap, rows, cols, dx, dy);
    return true;
  } finally {
    templateRoi?.delete();
    searchRoi?.delete();
    matchResult?.delete();
    bufMat?.delete();
    shiftedBufMat?.delete();
    warpMat?.delete();
  }
}

/**
 * Finds the nearest committed stroke RGB within a ±3px neighborhood so edge-flicker
 * inside occupiedGuardMask propagates the existing stroke's color instead of haloing.
 */
function findNearbyCommittedColor(
  bufData: Uint8ClampedArray,
  rows: number,
  cols: number,
  x: number,
  y: number,
): readonly [number, number, number] | null {
  for (let radius = 1; radius <= 3; radius += 1) {
    const minY = Math.max(0, y - radius);
    const maxY = Math.min(rows - 1, y + radius);
    const minX = Math.max(0, x - radius);
    const maxX = Math.min(cols - 1, x + radius);

    for (let ny = minY; ny <= maxY; ny += 1) {
      for (let nx = minX; nx <= maxX; nx += 1) {
        const nOffset = (ny * cols + nx) * 4;
        const r = bufData[nOffset];
        const g = bufData[nOffset + 1];
        const b = bufData[nOffset + 2];
        if (r !== 255 || g !== 255 || b !== 255) {
          return [r, g, b];
        }
      }
    }
  }
  return null;
}

/**
 * Self-healing, shift-compensated, non-destructive multi-color ink accumulator:
 * - Pauses stability increments, commits, and self-healing when global motion > 1.5%.
 * - Tracks ±12px micro-shifts via central cv.matchTemplate and shifts persistentBuffer via cv.warpAffine.
 * - Rejects edge-anchored arm/wrist contours and excludes HSV skin-tone regions.
 * - Uses a 7x7 elliptical occupiedGuardMask (3px radius) to prevent colored halos around existing strokes.
 * - Uses 10-frame erasure hysteresis (clearMap >= 10) and 6-frame commit stability (stabilityMap >= 6).
 */
export function accumulateVirtualInk(
  cv: CV,
  inkMaskMat: Mat,
  skinMaskMat: Mat,
  persistentBuffer: ImageData,
  stabilityMap: Uint8Array,
  clearMap: Uint8Array,
  activeInkColor: VirtualInkColor,
  isMotionFrozen: boolean,
  edgeTrimPercent = DEFAULT_EDGE_TRIM_PERCENT,
): void {
  if (isMotionFrozen) {
    return;
  }

  const rows = inkMaskMat.rows;
  const cols = inkMaskMat.cols;
  const pixelCount = rows * cols;
  const skinData = skinMaskMat.data;
  const bufData = persistentBuffer.data;
  const [targetR, targetG, targetB] = VIRTUAL_INK_PALETTE[activeInkColor].rgb;

  let fgMask: Mat | null = null;
  let labels: Mat | null = null;
  let stats: Mat | null = null;
  let centroids: Mat | null = null;
  let occupiedMask: Mat | null = null;
  let guardKernel: Mat | null = null;
  let occupiedGuardMask: Mat | null = null;

  try {
    fgMask = new cv.Mat();
    labels = new cv.Mat();
    stats = new cv.Mat();
    centroids = new cv.Mat();
    occupiedMask = new cv.Mat(rows, cols, cv.CV_8UC1);
    occupiedGuardMask = new cv.Mat();

    // inkMaskMat is white-background (0 = ink, 255 = paper); invert to foreground (255 = ink).
    cv.threshold(inkMaskMat, fgMask, 127, 255, cv.THRESH_BINARY_INV);

    populateOccupiedMaskFromBuffer(bufData, occupiedMask, pixelCount);

    const didShift = compensateMicroPaperShift(
      cv,
      occupiedMask,
      fgMask,
      persistentBuffer,
      stabilityMap,
      clearMap,
    );
    if (didShift) {
      populateOccupiedMaskFromBuffer(bufData, occupiedMask, pixelCount);
    }

    guardKernel = cv.getStructuringElement(
      cv.MORPH_ELLIPSE,
      new cv.Size(OCCUPIED_GUARD_KERNEL_SIZE, OCCUPIED_GUARD_KERNEL_SIZE),
    );
    cv.dilate(occupiedMask, occupiedGuardMask, guardKernel);
    const guardData = occupiedGuardMask.data;

    const numLabels = cv.connectedComponentsWithStats(
      fgMask,
      labels,
      stats,
      centroids,
      8,
      cv.CV_32S,
    );

    const suppressedLabels = new Uint8Array(numLabels);
    const borderWThreshold = cols * 0.25;
    const borderHThreshold = rows * 0.25;

    for (let label = 1; label < numLabels; label += 1) {
      const area = stats.intAt(label, cv.CC_STAT_AREA);
      const left = stats.intAt(label, cv.CC_STAT_LEFT);
      const top = stats.intAt(label, cv.CC_STAT_TOP);
      const boxW = stats.intAt(label, cv.CC_STAT_WIDTH);
      const boxH = stats.intAt(label, cv.CC_STAT_HEIGHT);

      const touchesSideOrBottom =
        left <= EDGE_ANCHOR_MARGIN_PX ||
        left + boxW >= cols - EDGE_ANCHOR_MARGIN_PX ||
        top + boxH >= rows - EDGE_ANCHOR_MARGIN_PX;
      const isLargerThanText =
        boxW > EDGE_TEXT_MAX_BOX_DIM ||
        boxH > EDGE_TEXT_MAX_BOX_DIM ||
        area > EDGE_TEXT_MAX_AREA;

      const touchesAnyBorder =
        left === 0 ||
        top === 0 ||
        left + boxW >= cols ||
        top + boxH >= rows;
      const isHugeBorderBlob =
        touchesAnyBorder &&
        (boxW * boxH > MAX_INK_BLOB_AREA ||
          boxW > borderWThreshold ||
          boxH > borderHThreshold);

      if (
        area > MAX_INK_BLOB_AREA ||
        (touchesSideOrBottom && isLargerThanText) ||
        isHugeBorderBlob
      ) {
        suppressedLabels[label] = 1;
      }
    }

    const labelData = labels.data32S;

    for (let i = 0; i < pixelCount; i += 1) {
      const label = labelData[i];
      const isSkin = skinData[i] > 0;
      const isSuppressedBlob = label > 0 && suppressedLabels[label] === 1;
      const isValidInk = label > 0 && !isSuppressedBlob && !isSkin;
      const isCleanPaper = label === 0 && !isSkin;

      const offset = i * 4;

      if (isCleanPaper) {
        stabilityMap[i] = 0;
        const isCommittedPixel =
          bufData[offset] !== 255 ||
          bufData[offset + 1] !== 255 ||
          bufData[offset + 2] !== 255;

        if (isCommittedPixel) {
          if (clearMap[i] < 255) {
            clearMap[i] += 1;
          }
          if (clearMap[i] >= CLEAR_FRAME_THRESHOLD) {
            bufData[offset] = 255;
            bufData[offset + 1] = 255;
            bufData[offset + 2] = 255;
            bufData[offset + 3] = 255;
            clearMap[i] = 0;
          }
        } else {
          clearMap[i] = 0;
        }
        continue;
      }

      clearMap[i] = 0;

      if (!isValidInk) {
        stabilityMap[i] = 0;
        continue;
      }

      if (stabilityMap[i] < 255) {
        stabilityMap[i] += 1;
      }

      if (stabilityMap[i] < STABILITY_FRAME_THRESHOLD) {
        continue;
      }

      // Only paint pixels that are currently pure white background.
      if (
        bufData[offset] === 255 &&
        bufData[offset + 1] === 255 &&
        bufData[offset + 2] === 255
      ) {
        if (guardData[i] === 0) {
          bufData[offset] = targetR;
          bufData[offset + 1] = targetG;
          bufData[offset + 2] = targetB;
          bufData[offset + 3] = 255;
        } else {
          const x = i % cols;
          const y = (i - x) / cols;
          const nearbyColor = findNearbyCommittedColor(
            bufData,
            rows,
            cols,
            x,
            y,
          );
          if (nearbyColor) {
            bufData[offset] = nearbyColor[0];
            bufData[offset + 1] = nearbyColor[1];
            bufData[offset + 2] = nearbyColor[2];
            bufData[offset + 3] = 255;
          }
        }
      }
    }

    applySafeEdgeMarginToBuffer(
      persistentBuffer,
      stabilityMap,
      clearMap,
      edgeTrimPercent,
    );
  } finally {
    fgMask?.delete();
    labels?.delete();
    stats?.delete();
    centroids?.delete();
    occupiedMask?.delete();
    guardKernel?.delete();
    occupiedGuardMask?.delete();
  }
}

const INK_COLOR_TO_ID: Record<VirtualInkColor, number> = {
  black: 1,
  red: 2,
  blue: 3,
  green: 4,
};

const ID_TO_RGB: ReadonlyArray<readonly [number, number, number]> = [
  [255, 255, 255],
  VIRTUAL_INK_PALETTE.black.rgb,
  VIRTUAL_INK_PALETTE.red.rgb,
  VIRTUAL_INK_PALETTE.blue.rgb,
  VIRTUAL_INK_PALETTE.green.rgb,
];

const COLOR_RESET_HYSTERESIS_FRAMES = 8;

function findNearbyColorId(
  pixelColorMap: Uint8Array,
  rows: number,
  cols: number,
  x: number,
  y: number,
): number {
  const minDy = Math.max(-2, -y);
  const maxDy = Math.min(2, rows - 1 - y);
  const minDx = Math.max(-2, -x);
  const maxDx = Math.min(2, cols - 1 - x);

  for (let dy = minDy; dy <= maxDy; dy += 1) {
    const rowOffset = (y + dy) * cols;
    for (let dx = minDx; dx <= maxDx; dx += 1) {
      if (dx === 0 && dy === 0) {
        continue;
      }
      const neighborId = pixelColorMap[rowOffset + x + dx];
      if (neighborId > 0) {
        return neighborId;
      }
    }
  }
  return 0;
}

/**
 * Updates the output RGBA buffer with stateless live ink visibility and flicker-resilient
 * per-pixel color memory:
 * - Wherever handMaskData > 128: freezes pixelColorMap[i], clearMap[i], and the output RGB pixel
 *   at their previous values so strokes underneath the hand do not flicker or disappear.
 * - Wherever handMaskData is 0 (unoccluded paper):
 *   - If ink is detected (inkData[i] === 0): resets clearMap[i] = 0; if pixelColorMap[i] === 0,
 *     inherits an adjacent committed stroke color (within ±2px) or assigns activeColorId;
 *     renders using ID_TO_RGB[pixelColorMap[i]].
 *   - If paper is white (inkData[i] !== 0): immediately renders pure white #FFFFFF so no
 *     hand/shadow trail remains, and only resets pixelColorMap[i] = 0 after
 *     COLOR_RESET_HYSTERESIS_FRAMES consecutive white frames so sensor flicker never recolors old ink.
 */
export function applyHandMaskedInkUpdate(
  inkMaskMat: Mat,
  handMaskData: Uint8ClampedArray | null,
  pixelColorMap: Uint8Array,
  clearMap: Uint8Array,
  persistentBuffer: ImageData,
  activeInkColor: VirtualInkColor,
  edgeTrimPercent = DEFAULT_EDGE_TRIM_PERCENT,
): void {
  const rows = inkMaskMat.rows;
  const cols = inkMaskMat.cols;
  const pixelCount = rows * cols;
  const inkData = inkMaskMat.data;
  const bufData = persistentBuffer.data;
  const activeColorId = INK_COLOR_TO_ID[activeInkColor];

  for (let i = 0; i < pixelCount; i += 1) {
    const offset = i * 4;
    if (handMaskData !== null && handMaskData[offset] > 128) {
      continue;
    }

    if (inkData[i] === 0) {
      clearMap[i] = 0;
      if (pixelColorMap[i] === 0) {
        const x = i % cols;
        const y = (i - x) / cols;
        const nearbyColorId = findNearbyColorId(pixelColorMap, rows, cols, x, y);
        pixelColorMap[i] = nearbyColorId > 0 ? nearbyColorId : activeColorId;
      }
      const rgb = ID_TO_RGB[pixelColorMap[i]] ?? ID_TO_RGB[activeColorId];
      bufData[offset] = rgb[0];
      bufData[offset + 1] = rgb[1];
      bufData[offset + 2] = rgb[2];
      bufData[offset + 3] = 255;
    } else {
      if (clearMap[i] < COLOR_RESET_HYSTERESIS_FRAMES) {
        clearMap[i] += 1;
      } else {
        pixelColorMap[i] = 0;
      }
      bufData[offset] = 255;
      bufData[offset + 1] = 255;
      bufData[offset + 2] = 255;
      bufData[offset + 3] = 255;
    }
  }

  applySafeEdgeMarginToBuffer(
    persistentBuffer,
    pixelColorMap,
    clearMap,
    edgeTrimPercent,
  );
}

/**
 * Renders the binary ink mask directly into an RGBA buffer in the active ink color
 * with zero temporal delay or hand masking (Live mode).
 */
export function renderLiveInkToBuffer(
  inkMaskMat: Mat,
  outputBuffer: ImageData,
  activeInkColor: VirtualInkColor,
  edgeTrimPercent = DEFAULT_EDGE_TRIM_PERCENT,
): void {
  const pixelCount = inkMaskMat.rows * inkMaskMat.cols;
  const inkData = inkMaskMat.data;
  const bufData = outputBuffer.data;
  const [targetR, targetG, targetB] = VIRTUAL_INK_PALETTE[activeInkColor].rgb;

  for (let i = 0; i < pixelCount; i += 1) {
    const offset = i * 4;
    if (inkData[i] === 0) {
      bufData[offset] = targetR;
      bufData[offset + 1] = targetG;
      bufData[offset + 2] = targetB;
    } else {
      bufData[offset] = 255;
      bufData[offset + 1] = 255;
      bufData[offset + 2] = 255;
    }
    bufData[offset + 3] = 255;
  }

  applySafeEdgeMarginToBuffer(
    outputBuffer,
    null,
    null,
    edgeTrimPercent,
  );
}

interface StyledToken {
  text: string;
  color: InkColor;
}

interface WrappedAlignedLine {
  tokens: StyledToken[];
  align: TextAlignment;
}

function measureLineTokensWidth(
  ctx: CanvasRenderingContext2D,
  tokens: readonly StyledToken[],
): number {
  let total = 0;
  for (const tok of tokens) {
    total += ctx.measureText(tok.text).width;
  }
  return total;
}

function wrapSegmentLines(
  ctx: CanvasRenderingContext2D,
  segments: readonly TextSegment[],
  lineAlignments: readonly TextAlignment[] | undefined,
  maxWidth: number,
): WrappedAlignedLine[] {
  let paragraphIndex = 0;
  const getAlign = (idx: number): TextAlignment =>
    lineAlignments?.[idx] ?? 'left';

  const lines: WrappedAlignedLine[] = [
    { tokens: [], align: getAlign(0) },
  ];

  const pushToken = (token: StyledToken): void => {
    const currentLine = lines[lines.length - 1].tokens;
    const lastToken = currentLine[currentLine.length - 1];
    if (lastToken && lastToken.color === token.color) {
      lastToken.text += token.text;
    } else {
      currentLine.push({ text: token.text, color: token.color });
    }
  };

  for (const segment of segments) {
    const paragraphs = segment.text.split('\n');

    for (let pIndex = 0; pIndex < paragraphs.length; pIndex += 1) {
      if (pIndex > 0) {
        paragraphIndex += 1;
        lines.push({ tokens: [], align: getAlign(paragraphIndex) });
      }

      const paragraph = paragraphs[pIndex];
      if (!paragraph) {
        continue;
      }

      const parts = paragraph.split(/(\s+)/);
      for (const part of parts) {
        if (!part) {
          continue;
        }

        const isWhitespace = /^\s+$/.test(part);
        const currentLine = lines[lines.length - 1].tokens;
        const currentWidth = measureLineTokensWidth(ctx, currentLine);
        const partWidth = ctx.measureText(part).width;

        if (isWhitespace) {
          if (currentLine.length > 0 && currentWidth + partWidth <= maxWidth) {
            pushToken({ text: part, color: segment.color });
          }
          continue;
        }

        if (currentLine.length > 0 && currentWidth + partWidth <= maxWidth) {
          pushToken({ text: part, color: segment.color });
          continue;
        }

        if (currentLine.length > 0) {
          lines.push({ tokens: [], align: getAlign(paragraphIndex) });
        }

        if (partWidth <= maxWidth) {
          pushToken({ text: part, color: segment.color });
        } else {
          let chunk = '';
          for (const char of part) {
            const candidate = chunk + char;
            if (ctx.measureText(candidate).width <= maxWidth) {
              chunk = candidate;
            } else {
              if (chunk) {
                pushToken({ text: chunk, color: segment.color });
                lines.push({ tokens: [], align: getAlign(paragraphIndex) });
              }
              chunk = char;
            }
          }
          if (chunk) {
            pushToken({ text: chunk, color: segment.color });
          }
        }
      }
    }
  }

  return lines;
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Renders multi-color typed TextBoxAnnotation items directly onto the final output canvas
 * with word wrapping and optional solid 2px rounded callout borders so the Student View
 * and PNG snapshots match the teacher's styled text.
 */
export function renderTextAnnotationsToCanvas(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  textBoxes: readonly TextBoxAnnotation[],
): void {
  if (textBoxes.length === 0 || canvasWidth <= 0 || canvasHeight <= 0) {
    return;
  }

  const scaleFactor = canvasHeight / TARGET_WARP_HEIGHT;

  for (const box of textBoxes) {
    const resolvedSegments: readonly TextSegment[] =
      box.segments.length > 0
        ? box.segments
        : box.text
          ? [{ text: box.text, color: box.activeColor }]
          : [];
    const hasContent = resolvedSegments.some(
      (seg) => seg.text.trim().length > 0,
    );
    if (!hasContent && !box.hasBorder) {
      continue;
    }

    const boxX = box.x * canvasWidth;
    const boxY = box.y * canvasHeight;
    const boxW = box.width * canvasWidth;
    const boxH = box.height * canvasHeight;

    if (boxW < 4 || boxH < 4) {
      continue;
    }

    const baseFontSize =
      TEXT_BOX_FONT_SIZES[box.fontSize] ?? TEXT_BOX_FONT_SIZES.md;
    const scaledFontSize = Math.max(12, Math.round(baseFontSize * scaleFactor));
    const fontWeight = box.isBold ? 700 : 500;
    const padding = Math.max(6, Math.round(8 * scaleFactor));
    const lineHeight = Math.round(scaledFontSize * 1.28);
    const maxTextWidth = Math.max(8, boxW - padding * 2);

    if (box.hasBorder) {
      ctx.save();
      traceRoundedRect(
        ctx,
        boxX,
        boxY,
        boxW,
        boxH,
        Math.round(6 * scaleFactor),
      );
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = Math.max(1.5, 2 * scaleFactor);
      ctx.stroke();
      ctx.restore();
    }

    if (!hasContent) {
      continue;
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(boxX, boxY, boxW, boxH);
    ctx.clip();

    ctx.font = `${fontWeight} ${scaledFontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.textBaseline = 'top';

    const wrappedLines = wrapSegmentLines(
      ctx,
      resolvedSegments,
      box.lineAligns,
      maxTextWidth,
    );
    let cursorY = boxY + padding;

    for (const line of wrappedLines) {
      if (cursorY > boxY + boxH) {
        break;
      }

      const lineWidth = measureLineTokensWidth(ctx, line.tokens);
      let cursorX = boxX + padding;
      if (line.align === 'center') {
        cursorX += Math.max(0, (maxTextWidth - lineWidth) / 2);
      } else if (line.align === 'right') {
        cursorX += Math.max(0, maxTextWidth - lineWidth);
      }

      for (const token of line.tokens) {
        ctx.fillStyle = VIRTUAL_INK_PALETTE[token.color].hex;
        ctx.fillText(token.text, cursorX, cursorY);
        cursorX += ctx.measureText(token.text).width;
      }

      cursorY += lineHeight;
    }

    ctx.restore();
  }
}

/**
 * Renders a slide image onto a #FFFFFF canvas, optionally clipping to revealRect
 * (used for the Student View so everything outside revealRect remains pure #FFFFFF).
 */
export function renderSlideToCanvas(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  slideImage: HTMLImageElement | null,
  revealRect: RevealRect | null,
): void {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  if (
    !slideImage ||
    !slideImage.complete ||
    slideImage.naturalWidth === 0 ||
    slideImage.naturalHeight === 0
  ) {
    return;
  }

  const scale = Math.min(
    canvasWidth / slideImage.naturalWidth,
    canvasHeight / slideImage.naturalHeight,
  );
  const drawW = slideImage.naturalWidth * scale;
  const drawH = slideImage.naturalHeight * scale;
  const drawX = (canvasWidth - drawW) / 2;
  const drawY = (canvasHeight - drawH) / 2;

  if (revealRect) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(
      revealRect.x * canvasWidth,
      revealRect.y * canvasHeight,
      revealRect.width * canvasWidth,
      revealRect.height * canvasHeight,
    );
    ctx.clip();
    ctx.drawImage(slideImage, drawX, drawY, drawW, drawH);
    ctx.restore();
  } else {
    ctx.drawImage(slideImage, drawX, drawY, drawW, drawH);
  }
}
