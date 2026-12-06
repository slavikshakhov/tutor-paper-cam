import { useRef, useState, type PointerEvent } from 'react';
import type { RevealRect } from '../types/whiteboard';

export interface RevealBoxOverlayProps {
  revealRect: RevealRect | null;
  onChangeRevealRect: (next: RevealRect | null) => void;
  disabled?: boolean;
}

type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

type InteractionState =
  | {
      kind: 'draw';
      startX: number;
      startY: number;
    }
  | {
      kind: 'move';
      offsetX: number;
      offsetY: number;
      width: number;
      height: number;
    }
  | {
      kind: 'resize';
      handle: ResizeHandle;
      initial: RevealRect;
    };

const MIN_RECT_SIZE = 0.04;

const HANDLES: ReadonlyArray<{
  id: ResizeHandle;
  leftPct: (r: RevealRect) => number;
  topPct: (r: RevealRect) => number;
  cursor: string;
}> = [
  { id: 'nw', leftPct: (r) => r.x * 100, topPct: (r) => r.y * 100, cursor: 'nwse-resize' },
  { id: 'n', leftPct: (r) => (r.x + r.width / 2) * 100, topPct: (r) => r.y * 100, cursor: 'ns-resize' },
  { id: 'ne', leftPct: (r) => (r.x + r.width) * 100, topPct: (r) => r.y * 100, cursor: 'nesw-resize' },
  { id: 'e', leftPct: (r) => (r.x + r.width) * 100, topPct: (r) => (r.y + r.height / 2) * 100, cursor: 'ew-resize' },
  { id: 'se', leftPct: (r) => (r.x + r.width) * 100, topPct: (r) => (r.y + r.height) * 100, cursor: 'nwse-resize' },
  { id: 's', leftPct: (r) => (r.x + r.width / 2) * 100, topPct: (r) => (r.y + r.height) * 100, cursor: 'ns-resize' },
  { id: 'sw', leftPct: (r) => r.x * 100, topPct: (r) => (r.y + r.height) * 100, cursor: 'nesw-resize' },
  { id: 'w', leftPct: (r) => r.x * 100, topPct: (r) => (r.y + r.height / 2) * 100, cursor: 'ew-resize' },
];

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function RevealBoxOverlay({
  revealRect,
  onChangeRevealRect,
  disabled = false,
}: RevealBoxOverlayProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const [interaction, setInteraction] = useState<InteractionState | null>(null);

  const toNormalizedPoint = (
    clientX: number,
    clientY: number,
  ): { x: number; y: number } => {
    const el = overlayRef.current;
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

  const handleBackgroundPointerDown = (
    event: PointerEvent<HTMLDivElement>,
  ): void => {
    if (disabled || event.target !== overlayRef.current) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const pt = toNormalizedPoint(event.clientX, event.clientY);
    setInteraction({ kind: 'draw', startX: pt.x, startY: pt.y });
    onChangeRevealRect({
      x: pt.x,
      y: pt.y,
      width: MIN_RECT_SIZE,
      height: MIN_RECT_SIZE,
    });
  };

  const handleBoxPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (disabled || !revealRect) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    overlayRef.current?.setPointerCapture(event.pointerId);
    const pt = toNormalizedPoint(event.clientX, event.clientY);
    setInteraction({
      kind: 'move',
      offsetX: pt.x - revealRect.x,
      offsetY: pt.y - revealRect.y,
      width: revealRect.width,
      height: revealRect.height,
    });
  };

  const handleResizePointerDown = (
    handle: ResizeHandle,
    event: PointerEvent<HTMLDivElement>,
  ): void => {
    if (disabled || !revealRect) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    overlayRef.current?.setPointerCapture(event.pointerId);
    setInteraction({
      kind: 'resize',
      handle,
      initial: revealRect,
    });
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (!interaction) {
      return;
    }
    const pt = toNormalizedPoint(event.clientX, event.clientY);

    if (interaction.kind === 'draw') {
      const x = Math.min(interaction.startX, pt.x);
      const y = Math.min(interaction.startY, pt.y);
      const width = Math.max(
        MIN_RECT_SIZE,
        Math.abs(pt.x - interaction.startX),
      );
      const height = Math.max(
        MIN_RECT_SIZE,
        Math.abs(pt.y - interaction.startY),
      );
      onChangeRevealRect({
        x: Math.min(1 - width, x),
        y: Math.min(1 - height, y),
        width,
        height,
      });
      return;
    }

    if (interaction.kind === 'move') {
      const nextX = Math.min(
        1 - interaction.width,
        Math.max(0, pt.x - interaction.offsetX),
      );
      const nextY = Math.min(
        1 - interaction.height,
        Math.max(0, pt.y - interaction.offsetY),
      );
      onChangeRevealRect({
        x: nextX,
        y: nextY,
        width: interaction.width,
        height: interaction.height,
      });
      return;
    }

    const { handle, initial } = interaction;
    let left = initial.x;
    let top = initial.y;
    let right = initial.x + initial.width;
    let bottom = initial.y + initial.height;

    if (handle.includes('w')) {
      left = Math.min(pt.x, right - MIN_RECT_SIZE);
    }
    if (handle.includes('e')) {
      right = Math.max(pt.x, left + MIN_RECT_SIZE);
    }
    if (handle.includes('n')) {
      top = Math.min(pt.y, bottom - MIN_RECT_SIZE);
    }
    if (handle.includes('s')) {
      bottom = Math.max(pt.y, top + MIN_RECT_SIZE);
    }

    onChangeRevealRect({
      x: clamp01(left),
      y: clamp01(top),
      width: Math.max(MIN_RECT_SIZE, clamp01(right) - clamp01(left)),
      height: Math.max(MIN_RECT_SIZE, clamp01(bottom) - clamp01(top)),
    });
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    if (!interaction) {
      return;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setInteraction(null);
  };

  const maskPath = revealRect
    ? `M 0 0 H 100 V 100 H 0 Z M ${(revealRect.x * 100).toFixed(3)} ${(revealRect.y * 100).toFixed(3)} H ${((revealRect.x + revealRect.width) * 100).toFixed(3)} V ${((revealRect.y + revealRect.height) * 100).toFixed(3)} H ${(revealRect.x * 100).toFixed(3)} Z`
    : null;

  return (
    <div
      ref={overlayRef}
      className={`reveal-overlay ${disabled ? 'is-disabled' : ''}`}
      onPointerDown={handleBackgroundPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {maskPath && (
        <svg
          className="reveal-mask-svg"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d={maskPath}
            fill="rgba(15, 23, 42, 0.34)"
            fillRule="evenodd"
          />
        </svg>
      )}

      {revealRect && (
        <>
          <div
            className="reveal-box"
            style={{
              left: `${revealRect.x * 100}%`,
              top: `${revealRect.y * 100}%`,
              width: `${revealRect.width * 100}%`,
              height: `${revealRect.height * 100}%`,
            }}
            onPointerDown={handleBoxPointerDown}
            title="Drag to move reveal box"
          />

          {HANDLES.map((h) => (
            <div
              key={h.id}
              className="reveal-handle"
              style={{
                left: `${h.leftPct(revealRect)}%`,
                top: `${h.topPct(revealRect)}%`,
                cursor: h.cursor,
              }}
              onPointerDown={(event) => handleResizePointerDown(h.id, event)}
            />
          ))}
        </>
      )}
    </div>
  );
}
