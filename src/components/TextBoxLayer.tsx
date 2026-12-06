import {
  useEffect,
  useLayoutEffect,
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
  type TextAlignment,
  type TextBoxAnnotation,
  type TextBoxFontSize,
  type TextSegment,
} from '../types/whiteboard';
import {
  applyAlignmentToLineIndices,
  applyTextEditToSegments,
  getIntersectingLineIndices,
  recolorSegmentRange,
  splitSegmentsByParagraph,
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

interface PendingSelection {
  id: string;
  start: number;
  end: number;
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

const ALIGNMENT_OPTIONS: ReadonlyArray<{
  id: TextAlignment;
  label: string;
  title: string;
}> = [
  { id: 'left', label: '⫷', title: 'Align Left' },
  { id: 'center', label: '≡', title: 'Align Center' },
  { id: 'right', label: '⫸', title: 'Align Right' },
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

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildEditableHtml(
  segments: readonly TextSegment[],
  lineAligns: readonly TextAlignment[] | undefined,
  fallbackText: string,
  fallbackColor: InkColor,
): string {
  const resolved: readonly TextSegment[] =
    segments.length > 0
      ? segments
      : fallbackText
        ? [{ text: fallbackText, color: fallbackColor }]
        : [];
  const paragraphs = splitSegmentsByParagraph(resolved);

  return paragraphs
    .map((lineSegs, idx) => {
      const align = lineAligns?.[idx] ?? 'left';
      const inner =
        lineSegs.length === 0
          ? '<br>'
          : lineSegs
              .map(
                (seg) =>
                  `<span style="color:${VIRTUAL_INK_PALETTE[seg.color].hex}">${escapeHtml(seg.text)}</span>`,
              )
              .join('');
      return `<div data-line-index="${idx}" style="text-align:${align}">${inner}</div>`;
    })
    .join('');
}

function readPlainTextFromEditable(root: HTMLElement): string {
  const raw = root.innerText ?? root.textContent ?? '';
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/\n$/, '');
}

function getEditableSelectionOffsets(
  root: HTMLElement | null,
): { start: number; end: number } | null {
  if (!root) {
    return null;
  }
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) {
    return null;
  }
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return null;
  }

  const preStart = document.createRange();
  preStart.selectNodeContents(root);
  preStart.setEnd(range.startContainer, range.startOffset);
  const start = preStart.toString().length;

  const preEnd = document.createRange();
  preEnd.selectNodeContents(root);
  preEnd.setEnd(range.endContainer, range.endOffset);
  const end = preEnd.toString().length;

  return { start: Math.min(start, end), end: Math.max(start, end) };
}

function resolveDomPosition(
  root: HTMLElement,
  charOffset: number,
): { node: Node; offset: number } | null {
  const lineDivs = Array.from(root.children);
  if (lineDivs.length === 0) {
    return { node: root, offset: 0 };
  }

  let remaining = Math.max(0, charOffset);
  for (let lineIdx = 0; lineIdx < lineDivs.length; lineIdx += 1) {
    const lineEl = lineDivs[lineIdx];
    const lineLen = (lineEl.textContent ?? '').length;

    if (remaining <= lineLen || lineIdx === lineDivs.length - 1) {
      const walker = document.createTreeWalker(lineEl, NodeFilter.SHOW_TEXT);
      let current = walker.nextNode();
      let consumed = 0;
      while (current) {
        const len = (current.textContent ?? '').length;
        if (remaining <= consumed + len) {
          return { node: current, offset: remaining - consumed };
        }
        consumed += len;
        current = walker.nextNode();
      }
      return { node: lineEl, offset: 0 };
    }

    remaining -= lineLen;
  }

  return null;
}

function setEditableSelectionOffsets(
  root: HTMLElement,
  start: number,
  end: number,
): void {
  const startPos = resolveDomPosition(root, start);
  const endPos = resolveDomPosition(root, end);
  if (!startPos || !endPos) {
    return;
  }
  const selection = window.getSelection();
  if (!selection) {
    return;
  }
  const range = document.createRange();
  range.setStart(startPos.node, startPos.offset);
  range.setEnd(endPos.node, endPos.offset);
  selection.removeAllRanges();
  selection.addRange(range);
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
  const editorRef = useRef<HTMLDivElement>(null);
  const forceDomSyncRef = useRef<boolean>(false);
  const lastSyncedEditingIdRef = useRef<string | null>(null);
  const pendingSelectionRef = useRef<PendingSelection | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [dragCreate, setDragCreate] = useState<DragCreateState | null>(null);
  const [dragMove, setDragMove] = useState<DragMoveState | null>(null);

  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editingId || !editor) {
      lastSyncedEditingIdRef.current = null;
      return;
    }

    const activeBox = textBoxes.find((item) => item.id === editingId);
    if (!activeBox) {
      return;
    }

    const isNewEditor = lastSyncedEditingIdRef.current !== editingId;
    const isFocused = document.activeElement === editor;

    if (isNewEditor || forceDomSyncRef.current || !isFocused) {
      editor.innerHTML = buildEditableHtml(
        activeBox.segments,
        activeBox.lineAligns,
        activeBox.text,
        activeBox.activeColor,
      );
      lastSyncedEditingIdRef.current = editingId;
      forceDomSyncRef.current = false;

      if (isNewEditor) {
        editor.focus();
        const len = activeBox.text.length;
        setEditableSelectionOffsets(editor, len, len);
      } else if (
        pendingSelectionRef.current &&
        pendingSelectionRef.current.id === editingId
      ) {
        setEditableSelectionOffsets(
          editor,
          pendingSelectionRef.current.start,
          pendingSelectionRef.current.end,
        );
        pendingSelectionRef.current = null;
      }
    }
  }, [editingId, textBoxes]);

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
        text: '',
        segments: [],
        lineAligns: ['left'],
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

  const handleEditorKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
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
    const sel =
      editingId === box.id
        ? getEditableSelectionOffsets(editorRef.current)
        : null;

    if (sel && sel.start !== sel.end) {
      const updatedSegments = recolorSegmentRange(
        box.segments,
        sel.start,
        sel.end,
        colorKey,
      );
      forceDomSyncRef.current = true;
      pendingSelectionRef.current = {
        id: box.id,
        start: sel.start,
        end: sel.end,
      };
      onUpdateBox(box.id, {
        segments: updatedSegments,
        activeColor: colorKey,
      });
      return;
    }

    if (editingId === box.id && editorRef.current) {
      document.execCommand('styleWithCSS', false, 'true');
      document.execCommand(
        'foreColor',
        false,
        VIRTUAL_INK_PALETTE[colorKey].hex,
      );
    }

    onUpdateBox(box.id, { activeColor: colorKey });
  };

  const handleSelectBoxAlignment = (
    box: TextBoxAnnotation,
    align: TextAlignment,
  ): void => {
    const plainText = box.text;
    const paragraphs = plainText.split('\n');
    const sel =
      editingId === box.id
        ? getEditableSelectionOffsets(editorRef.current)
        : null;

    const targetIndices = sel
      ? getIntersectingLineIndices(plainText, sel.start, sel.end)
      : paragraphs.map((_, idx) => idx);

    const nextAligns = applyAlignmentToLineIndices(
      box.lineAligns,
      paragraphs.length,
      targetIndices,
      align,
    );

    forceDomSyncRef.current = true;
    if (sel) {
      pendingSelectionRef.current = {
        id: box.id,
        start: sel.start,
        end: sel.end,
      };
    }

    onUpdateBox(box.id, { lineAligns: nextAligns });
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
        const baseFontPx =
          TEXT_BOX_FONT_SIZES[box.fontSize] ?? TEXT_BOX_FONT_SIZES.md;
        const scaledFontPx = Math.max(
          12,
          Math.round(baseFontPx * previewFontScale),
        );
        const scaledPaddingPx = Math.max(6, Math.round(8 * previewFontScale));
        const fontWeight = box.isBold ? 700 : 500;

        const activeSelection = isEditing
          ? getEditableSelectionOffsets(editorRef.current)
          : null;
        const activeLineIndices = activeSelection
          ? getIntersectingLineIndices(
              box.text,
              activeSelection.start,
              activeSelection.end,
            )
          : [0];
        const activeLineAlign =
          box.lineAligns?.[activeLineIndices[0]] ?? 'left';

        return (
          <div
            key={box.id}
            data-textbox-id={box.id}
            className={`textbox-item ${isEditing ? 'is-editing' : ''}`}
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

                <div className="textbox-mini-divider" />

                <div className="textbox-mini-sizes">
                  {ALIGNMENT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`textbox-mini-btn ${activeLineAlign === opt.id ? 'is-active' : ''}`}
                      onMouseDown={preventBlurOnMouseDown}
                      onClick={(event) => {
                        event.stopPropagation();
                        handleSelectBoxAlignment(box, opt.id);
                      }}
                      title={opt.title}
                      aria-label={opt.title}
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
              <div
                ref={editorRef}
                className="textbox-editable"
                contentEditable
                suppressContentEditableWarning
                data-placeholder="Type note… (Esc to finish)"
                style={{
                  fontSize: `${scaledFontPx}px`,
                  fontWeight,
                  padding: `${scaledPaddingPx}px`,
                }}
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
                onKeyDown={handleEditorKeyDown}
                onInput={(event) => {
                  const nextText = readPlainTextFromEditable(
                    event.currentTarget,
                  );
                  const updatedSegments = applyTextEditToSegments(
                    box.segments,
                    box.text,
                    nextText,
                    box.activeColor,
                  );
                  onUpdateBox(box.id, {
                    text: nextText,
                    segments: updatedSegments,
                  });
                }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
