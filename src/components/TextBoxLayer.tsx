import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import {
  TEXT_BOX_FONT_SIZES,
  VIRTUAL_INK_ORDER,
  VIRTUAL_INK_PALETTE,
  type InkColor,
  type TextBoxAnnotation,
  type TextBoxFontSize,
} from '../types/whiteboard';
import {
  applyTextEditToSegments,
  recolorSegmentRange,
  segmentsToPlainText,
} from '../utils/textSegments';

export interface TextBoxLayerProps {
  textBoxes: readonly TextBoxAnnotation[];
  isTextMode: boolean;
  activeInkColor: InkColor;
  onCreateBox: (box: TextBoxAnnotation) => void;
  onUpdateBox: (id: string, patch: Partial<TextBoxAnnotation>) => void;
  onDeleteBox: (id: string) => void;
}

interface DragCreateState {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

interface DragMoveState {
  id: string;
  pointerOffsetX: number;
  pointerOffsetY: number;
}

const DEFAULT_BOX_WIDTH = 0.28;
const DEFAULT_BOX_HEIGHT = 0.12;
const MIN_DRAG_CREATE_SIZE = 0.025;
const DEFAULT_FONT_SIZE: TextBoxFontSize = 'md';

const FONT_SIZE_OPTIONS: ReadonlyArray<{
  id: TextBoxFontSize;
  label: string;
}> = [
  { id: 'sm', label: 'S' },
  { id: 'md', label: 'M' },
  { id: 'lg', label: 'L' },
];

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function generateBoxId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function preventBlurOnMouseDown(event: MouseEvent<HTMLElement>): void {
  event.preventDefault();
}

export function TextBoxLayer({
  textBoxes,
  isTextMode,
  activeInkColor,
  onCreateBox,
  onUpdateBox,
  onDeleteBox,
}: TextBoxLayerProps) {
  const layerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [dragCreate, setDragCreate] = useState<DragCreateState | null>(null);
  const [dragMove, setDragMove] = useState<DragMoveState | null>(null);

  useEffect(() => {
    if (editingId && textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [editingId]);

  useEffect(() => {
    if (!isTextMode) {
      setEditingId(null);
      setDragCreate(null);
      setDragMove(null);
    }
  }, [isTextMode]);

  useEffect(() => {
    if (!editingId) {
      return;
    }

    const handleOutsidePointerDown = (event: globalThis.PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Element)) {
        setEditingId(null);
        return;
      }
      const activeContainer = target.closest(`[data-textbox-id="${editingId}"]`);
      if (!activeContainer) {
        setEditingId(null);
      }
    };

    document.addEventListener('pointerdown', handleOutsidePointerDown);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointerDown);
    };
  }, [editingId]);

  const toNormalizedPoint = (
    clientX: number,
    clientY: number,
  ): { x: number; y: number } => {
    const el = layerRef.current;
    if (!el) {
      return { x: 0, y: 0 };
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return { x: 0, y: 0 };
    }
    return {
      x: clamp01((clientX - rect.left) / rect.width),
      y: clamp01((clientY - rect.top) / rect.height),
    };
  };

  const handleLayerPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (!isTextMode || event.target !== layerRef.current) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const pt = toNormalizedPoint(event.clientX, event.clientY);
    setEditingId(null);
    setDragCreate({
      startX: pt.x,
      startY: pt.y,
      currentX: pt.x,
      currentY: pt.y,
    });
  };

  const handleLayerPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (dragCreate) {
      const pt = toNormalizedPoint(event.clientX, event.clientY);
      setDragCreate((prev) =>
        prev ? { ...prev, currentX: pt.x, currentY: pt.y } : null,
      );
      return;
    }

    if (dragMove) {
      const box = textBoxes.find((item) => item.id === dragMove.id);
      if (!box) {
        return;
      }
      const pt = toNormalizedPoint(event.clientX, event.clientY);
      const nextX = Math.min(
        1 - box.width,
        Math.max(0, pt.x - dragMove.pointerOffsetX),
      );
      const nextY = Math.min(
        1 - box.height,
        Math.max(0, pt.y - dragMove.pointerOffsetY),
      );
      onUpdateBox(box.id, { x: nextX, y: nextY });
    }
  };

  const handleLayerPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    if (dragCreate) {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }

      const rawX = Math.min(dragCreate.startX, dragCreate.currentX);
      const rawY = Math.min(dragCreate.startY, dragCreate.currentY);
      const rawW = Math.abs(dragCreate.currentX - dragCreate.startX);
      const rawH = Math.abs(dragCreate.currentY - dragCreate.startY);

      const useDefaultSize =
        rawW < MIN_DRAG_CREATE_SIZE && rawH < MIN_DRAG_CREATE_SIZE;
      const width = useDefaultSize ? DEFAULT_BOX_WIDTH : Math.max(0.08, rawW);
      const height = useDefaultSize ? DEFAULT_BOX_HEIGHT : Math.max(0.06, rawH);
      const x = Math.min(1 - width, rawX);
      const y = Math.min(1 - height, rawY);

      const newBox: TextBoxAnnotation = {
        id: generateBoxId(),
        x,
        y,
        width,
        height,
        segments: [],
        activeColor: activeInkColor,
        fontSize: DEFAULT_FONT_SIZE,
        isBold: false,
        hasBorder: false,
      };

      setDragCreate(null);
      onCreateBox(newBox);
      setEditingId(newBox.id);
      return;
    }

    if (dragMove) {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      setDragMove(null);
    }
  };

  const handleStartMove = (
    box: TextBoxAnnotation,
    event: PointerEvent<HTMLSpanElement>,
  ): void => {
    event.preventDefault();
    event.stopPropagation();
    layerRef.current?.setPointerCapture(event.pointerId);
    const pt = toNormalizedPoint(event.clientX, event.clientY);
    setDragMove({
      id: box.id,
      pointerOffsetX: pt.x - box.x,
      pointerOffsetY: pt.y - box.y,
    });
  };

  const handleTextareaKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
  ): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.currentTarget.blur();
      setEditingId(null);
    }
  };

  const handleSelectBoxColor = (
    box: TextBoxAnnotation,
    colorKey: InkColor,
  ): void => {
    const textarea = textareaRef.current;
    if (
      textarea &&
      editingId === box.id &&
      textarea.selectionStart !== textarea.selectionEnd
    ) {
      const updatedSegments = recolorSegmentRange(
        box.segments,
        textarea.selectionStart,
        textarea.selectionEnd,
        colorKey,
      );
      onUpdateBox(box.id, {
        segments: updatedSegments,
        activeColor: colorKey,
      });
      return;
    }

    onUpdateBox(box.id, { activeColor: colorKey });
  };

  const previewRect = dragCreate
    ? {
        x: Math.min(dragCreate.startX, dragCreate.currentX),
        y: Math.min(dragCreate.startY, dragCreate.currentY),
        width: Math.abs(dragCreate.currentX - dragCreate.startX),
        height: Math.abs(dragCreate.currentY - dragCreate.startY),
      }
    : null;

  const layerRect = layerRef.current?.getBoundingClientRect();
  const previewFontScale =
    layerRect && layerRect.height > 0 ? layerRect.height / 720 : 1;

  return (
    <div
      ref={layerRef}
      className={`textbox-layer ${isTextMode ? 'is-text-mode' : ''}`}
      onPointerDown={handleLayerPointerDown}
      onPointerMove={handleLayerPointerMove}
      onPointerUp={handleLayerPointerUp}
      onPointerCancel={handleLayerPointerUp}
    >
      {previewRect && (
        <div
          className="textbox-preview"
          style={{
            left: `${previewRect.x * 100}%`,
            top: `${previewRect.y * 100}%`,
            width: `${previewRect.width * 100}%`,
            height: `${previewRect.height * 100}%`,
            borderColor: VIRTUAL_INK_PALETTE[activeInkColor].hex,
          }}
        />
      )}

      {textBoxes.map((box) => {
        const isEditing = editingId === box.id;
        const plainText = segmentsToPlainText(box.segments);
        const baseFontPx =
          TEXT_BOX_FONT_SIZES[box.fontSize] ?? TEXT_BOX_FONT_SIZES.md;
        const scaledTextareaFontPx = Math.max(
          12,
          Math.round(baseFontPx * previewFontScale),
        );
        const scaledPaddingPx = Math.max(6, Math.round(8 * previewFontScale));
        const fontWeight = box.isBold ? 700 : 500;

        return (
          <div
            key={box.id}
            data-textbox-id={box.id}
            className={`textbox-item ${isEditing ? 'is-editing' : ''} ${box.hasBorder ? 'has-border' : ''}`}
            style={{
              left: `${box.x * 100}%`,
              top: `${box.y * 100}%`,
              width: `${box.width * 100}%`,
              height: `${box.height * 100}%`,
            }}
            onClick={(event) => {
              event.stopPropagation();
              setEditingId(box.id);
            }}
          >
            {isEditing && (
              <div
                className="textbox-mini-toolbar"
                onMouseDown={preventBlurOnMouseDown}
                onClick={(event) => event.stopPropagation()}
              >
                <span
                  className="textbox-drag-grip"
                  onPointerDown={(event) => handleStartMove(box, event)}
                  title="Drag to move text box"
                >
                  ⋮⋮
                </span>

                <div className="textbox-mini-divider" />

                <div className="textbox-mini-swatches">
                  {VIRTUAL_INK_ORDER.map((colorKey) => {
                    const def = VIRTUAL_INK_PALETTE[colorKey];
                    const isSelected = box.activeColor === colorKey;
                    return (
                      <button
                        key={colorKey}
                        type="button"
                        className={`textbox-mini-swatch ${isSelected ? 'is-selected' : ''}`}
                        style={{ backgroundColor: def.hex }}
                        onMouseDown={preventBlurOnMouseDown}
                        onClick={(event) => {
                          event.stopPropagation();
                          handleSelectBoxColor(box, colorKey);
                        }}
                        title={`${def.label} text`}
                        aria-label={`Set text color to ${def.label}`}
                      />
                    );
                  })}
                </div>

                <div className="textbox-mini-divider" />

                <div className="textbox-mini-sizes">
                  {FONT_SIZE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`textbox-mini-btn ${box.fontSize === opt.id ? 'is-active' : ''}`}
                      onMouseDown={preventBlurOnMouseDown}
                      onClick={(event) => {
                        event.stopPropagation();
                        onUpdateBox(box.id, { fontSize: opt.id });
                      }}
                      title={`Font size ${opt.label}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  className={`textbox-mini-btn textbox-mini-bold ${box.isBold ? 'is-active' : ''}`}
                  onMouseDown={preventBlurOnMouseDown}
                  onClick={(event) => {
                    event.stopPropagation();
                    onUpdateBox(box.id, { isBold: !box.isBold });
                  }}
                  title="Toggle Bold"
                >
                  B
                </button>

                <button
                  type="button"
                  className={`textbox-mini-btn ${box.hasBorder ? 'is-active' : ''}`}
                  onMouseDown={preventBlurOnMouseDown}
                  onClick={(event) => {
                    event.stopPropagation();
                    onUpdateBox(box.id, { hasBorder: !box.hasBorder });
                  }}
                  title="Toggle callout border (visible to students)"
                >
                  ▭
                </button>

                <div className="textbox-mini-divider" />

                <button
                  type="button"
                  className="textbox-delete-btn"
                  onMouseDown={preventBlurOnMouseDown}
                  onClick={(event) => {
                    event.stopPropagation();
                    setEditingId(null);
                    onDeleteBox(box.id);
                  }}
                  title="Delete text box"
                  aria-label="Delete text box"
                >
                  ×
                </button>
              </div>
            )}

            {isEditing && (
              <div className="textbox-editor-wrap">
                <div
                  className="textbox-mirror"
                  aria-hidden="true"
                  style={{
                    fontSize: `${scaledTextareaFontPx}px`,
                    fontWeight,
                    padding: `${scaledPaddingPx}px`,
                  }}
                >
                  {box.segments.map((seg, idx) => (
                    <span
                      key={idx}
                      style={{ color: VIRTUAL_INK_PALETTE[seg.color].hex }}
                    >
                      {seg.text}
                    </span>
                  ))}
                </div>
                <textarea
                  ref={textareaRef}
                  className="textbox-textarea"
                  value={plainText}
                  style={{
                    fontSize: `${scaledTextareaFontPx}px`,
                    fontWeight,
                    padding: `${scaledPaddingPx}px`,
                  }}
                  placeholder="Type note… (Esc to finish)"
                  onChange={(event) => {
                    const updatedSegments = applyTextEditToSegments(
                      box.segments,
                      plainText,
                      event.target.value,
                      box.activeColor,
                    );
                    onUpdateBox(box.id, { segments: updatedSegments });
                  }}
                  onKeyDown={handleTextareaKeyDown}
                  onClick={(event) => event.stopPropagation()}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
