import { useEffect, useRef, useState } from 'react';

export interface SettingsPopoverProps {
  inkStrength: number;
  onChangeInkStrength: (value: number) => void;
  lineThickness: number;
  onChangeLineThickness: (value: number) => void;
  edgeTrimPercent: number;
  onChangeEdgeTrimPercent: (value: number) => void;
}

export function SettingsPopover({
  inkStrength,
  onChangeInkStrength,
  lineThickness,
  onChangeLineThickness,
  edgeTrimPercent,
  onChangeEdgeTrimPercent,
}: SettingsPopoverProps) {
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handlePointerDown = (event: MouseEvent): void => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} className="settings-popover-anchor">
      <button
        type="button"
        className={`toolbar-btn ${isOpen ? 'is-active' : ''}`}
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        title="Ink & Stroke Settings"
      >
        ⚙ Settings
      </button>

      {isOpen && (
        <div
          className="settings-popover"
          role="dialog"
          aria-label="Whiteboard ink settings"
        >
          <div className="settings-row">
            <div className="settings-row-header">
              <label htmlFor="settings-ink-darkness">Ink Darkness</label>
              <span className="settings-value">{inkStrength}</span>
            </div>
            <input
              id="settings-ink-darkness"
              className="settings-slider"
              type="range"
              min={0}
              max={100}
              value={inkStrength}
              onChange={(event) =>
                onChangeInkStrength(Number(event.target.value))
              }
            />
          </div>

          <div className="settings-row">
            <div className="settings-row-header">
              <label htmlFor="settings-line-thickness">Line Thickness</label>
              <span className="settings-value">{lineThickness}</span>
            </div>
            <input
              id="settings-line-thickness"
              className="settings-slider"
              type="range"
              min={0}
              max={100}
              step={1}
              value={lineThickness}
              onChange={(event) =>
                onChangeLineThickness(Number(event.target.value))
              }
            />
          </div>

          <div className="settings-row">
            <div className="settings-row-header">
              <label htmlFor="settings-edge-trim">Edge Trim</label>
              <span className="settings-value">
                {edgeTrimPercent.toFixed(1)}%
              </span>
            </div>
            <input
              id="settings-edge-trim"
              className="settings-slider"
              type="range"
              min={0}
              max={8}
              step={0.5}
              value={edgeTrimPercent}
              onChange={(event) =>
                onChangeEdgeTrimPercent(Number(event.target.value))
              }
            />
          </div>
        </div>
      )}
    </div>
  );
}
