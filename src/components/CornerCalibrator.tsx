import { useCallback, useRef, useState, type PointerEvent } from 'react';
import type { CornerHandleIndex, CornerPoints } from '../types/whiteboard';

export interface CornerCalibratorProps {
  corners: CornerPoints;
  onChangeCorners: (nextCorners: CornerPoints) => void;
}

const HANDLE_LABELS: readonly string[] = ['TL', 'TR', 'BR', 'BL'];

function clampNormalized(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function CornerCalibrator({
  corners,
  onChangeCorners,
}: CornerCalibratorProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [activeIndex, setActiveIndex] = useState<CornerHandleIndex | null>(null);

  const updateCornerFromPointer = useCallback(
    (index: CornerHandleIndex, clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) {
        return;
      }

      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return;
      }

      const x = clampNormalized((clientX - rect.left) / rect.width);
      const y = clampNormalized((clientY - rect.top) / rect.height);

      const nextCorners: CornerPoints = [
        corners[0],
        corners[1],
        corners[2],
        corners[3],
      ];
      nextCorners[index] = { x, y };
      onChangeCorners(nextCorners);
    },
    [corners, onChangeCorners],
  );

  const handlePointerDown = (
    index: CornerHandleIndex,
    event: PointerEvent<SVGGElement>,
  ): void => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setActiveIndex(index);
    updateCornerFromPointer(index, event.clientX, event.clientY);
  };

  const handlePointerMove = (
    index: CornerHandleIndex,
    event: PointerEvent<SVGGElement>,
  ): void => {
    if (activeIndex !== index) {
      return;
    }
    updateCornerFromPointer(index, event.clientX, event.clientY);
  };

  const handlePointerUp = (
    index: CornerHandleIndex,
    event: PointerEvent<SVGGElement>,
  ): void => {
    if (activeIndex !== index) {
      return;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setActiveIndex(null);
  };

  const polygonPoints = corners
    .map((pt) => `${(pt.x * 100).toFixed(3)},${(pt.y * 100).toFixed(3)}`)
    .join(' ');

  const maskPath = `M 0 0 H 100 V 100 H 0 Z M ${corners
    .map((pt) => `${(pt.x * 100).toFixed(3)} ${(pt.y * 100).toFixed(3)}`)
    .join(' L ')} Z`;

  return (
    <svg
      ref={svgRef}
      className="calibrator-overlay"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-label="Paper corner calibrator"
    >
      <path d={maskPath} fill="rgba(15, 23, 42, 0.45)" fillRule="evenodd" />

      <polygon
        points={polygonPoints}
        fill="none"
        stroke="#2563eb"
        strokeWidth="0.4"
        vectorEffect="non-scaling-stroke"
      />

      {corners.map((corner, rawIndex) => {
        const index = rawIndex as CornerHandleIndex;
        const cx = corner.x * 100;
        const cy = corner.y * 100;
        const isActive = activeIndex === index;

        return (
          <g
            key={HANDLE_LABELS[index]}
            className="calibrator-handle"
            onPointerDown={(event) => handlePointerDown(index, event)}
            onPointerMove={(event) => handlePointerMove(index, event)}
            onPointerUp={(event) => handlePointerUp(index, event)}
            onPointerCancel={(event) => handlePointerUp(index, event)}
          >
            <circle
              cx={cx}
              cy={cy}
              r={isActive ? 2.4 : 1.9}
              fill={isActive ? '#1d4ed8' : '#2563eb'}
              stroke="#ffffff"
              strokeWidth="0.35"
            />
            <text
              x={cx}
              y={cy + 0.55}
              textAnchor="middle"
              dominantBaseline="middle"
              fill="#ffffff"
              fontSize="1.6"
              fontWeight="700"
              pointerEvents="none"
            >
              {HANDLE_LABELS[index]}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
