export interface CameraDevice {
  deviceId: string;
  label: string;
}

export type ColorMode = 'bw' | 'color';

export type WorkspaceMode = 'live' | 'slides';

export type SlideFitMode = 'contain' | 'fit-width';

export interface SlideItem {
  id: string;
  imageDataUrl: string;
  title: string;
}

export interface RevealRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type RotationAngle = 0 | 90 | 180 | 270;

export type VirtualInkColor = 'black' | 'red' | 'blue' | 'green';

export type InkColor = VirtualInkColor;

export type TextBoxFontSize = 'sm' | 'md' | 'lg';

export type TextAlignment = 'left' | 'center' | 'right';

export const TEXT_BOX_FONT_SIZES: Record<TextBoxFontSize, number> = {
  sm: 20,
  md: 28,
  lg: 38,
};

export interface TextSegment {
  text: string;
  color: InkColor;
}

export interface TextBoxAnnotation {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  segments: TextSegment[];
  lineAligns?: TextAlignment[];
  activeColor: InkColor;
  fontSize: TextBoxFontSize;
  isBold?: boolean;
  hasBorder?: boolean;
}

export interface InkColorDefinition {
  id: VirtualInkColor;
  label: string;
  hex: string;
  rgb: readonly [number, number, number];
  hotkey: string;
}

export const VIRTUAL_INK_ORDER: readonly VirtualInkColor[] = [
  'black',
  'red',
  'blue',
  'green',
];

export const VIRTUAL_INK_PALETTE: Record<VirtualInkColor, InkColorDefinition> = {
  black: {
    id: 'black',
    label: 'Black',
    hex: '#000000',
    rgb: [0, 0, 0],
    hotkey: '1',
  },
  red: {
    id: 'red',
    label: 'Red',
    hex: '#D92626',
    rgb: [217, 38, 38],
    hotkey: '2',
  },
  blue: {
    id: 'blue',
    label: 'Blue',
    hex: '#1D4ED8',
    rgb: [29, 78, 216],
    hotkey: '3',
  },
  green: {
    id: 'green',
    label: 'Green',
    hex: '#15803D',
    rgb: [21, 128, 61],
    hotkey: '4',
  },
};

export interface NormalizedPoint {
  x: number;
  y: number;
}

/**
 * Four normalized corner points in clockwise order:
 * [topLeft, topRight, bottomRight, bottomLeft], each coordinate in [0, 1].
 */
export type CornerPoints = [
  NormalizedPoint,
  NormalizedPoint,
  NormalizedPoint,
  NormalizedPoint,
];

export type CornerHandleIndex = 0 | 1 | 2 | 3;

export interface ProcessingSettings {
  colorMode: ColorMode;
  activeInkColor: VirtualInkColor;
  rotation: RotationAngle;
  inkStrength: number;
  lineThickness: number;
  edgeTrimPercent: number;
  corners: CornerPoints;
}

export interface PersistedWhiteboardSettings {
  inkStrength: number;
  lineThickness: number;
  edgeTrimPercent: number;
  rotation: RotationAngle;
  corners: CornerPoints;
}

export type OpenCvStatus = 'idle' | 'loading' | 'ready' | 'error';

export const DEFAULT_CORNERS: CornerPoints = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

export const DEFAULT_INK_STRENGTH = 65;
export const DEFAULT_LINE_THICKNESS = 0;
export const DEFAULT_EDGE_TRIM_PERCENT = 4.5;

export const DEFAULT_PROCESSING_SETTINGS: ProcessingSettings = {
  colorMode: 'bw',
  activeInkColor: 'black',
  rotation: 0,
  inkStrength: DEFAULT_INK_STRENGTH,
  lineThickness: DEFAULT_LINE_THICKNESS,
  edgeTrimPercent: DEFAULT_EDGE_TRIM_PERCENT,
  corners: DEFAULT_CORNERS,
};
