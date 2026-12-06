import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  VIRTUAL_INK_ORDER,
  VIRTUAL_INK_PALETTE,
  type CameraDevice,
  type ColorMode,
  type OpenCvStatus,
  type RevealRect,
  type RotationAngle,
  type SlideFitMode,
  type SlideItem,
  type VirtualInkColor,
  type WorkspaceMode,
} from '../types/whiteboard';
import { SettingsPopover } from './SettingsPopover';

export interface ToolbarProps {
  workspaceMode: WorkspaceMode;
  onChangeWorkspaceMode: (mode: WorkspaceMode) => void;
  devices: CameraDevice[];
  selectedDeviceId: string;
  onSelectDevice: (deviceId: string) => void;
  colorMode: ColorMode;
  onToggleColorMode: () => void;
  activeInkColor: VirtualInkColor;
  onSelectInkColor: (color: VirtualInkColor) => void;
  onClearPage: () => void;
  onNewPage: () => void;
  isTextMode: boolean;
  onToggleTextMode: () => void;
  hasTextBoxes: boolean;
  onClearTextBoxes: () => void;
  rotation: RotationAngle;
  onRotateCcw: () => void;
  onRotateCw: () => void;
  inkStrength: number;
  onChangeInkStrength: (value: number) => void;
  lineThickness: number;
  onChangeLineThickness: (value: number) => void;
  edgeTrimPercent: number;
  onChangeEdgeTrimPercent: (value: number) => void;
  isCalibrating: boolean;
  onToggleCalibrate: () => void;
  onResetCorners: () => void;
  onSaveSnapshot: () => void;
  onSaveLessonPdf: () => void;
  onOpenStudentWindow: () => void;
  slides: readonly SlideItem[];
  slideCount: number;
  currentSlideIndex: number;
  onSelectSlide: (index: number) => void;
  onPrevSlide: () => void;
  onNextSlide: () => void;
  onDeleteSlide: () => void;
  onClearAllSlides: () => void;
  onSnapCameraToSlide: () => void;
  onUploadSlideFiles: (files: FileList) => void;
  revealRect: RevealRect | null;
  onToggleRevealAll: () => void;
  onClearReveal: () => void;
  slideFitMode: SlideFitMode;
  onChangeSlideFitMode: (mode: SlideFitMode) => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  openCvStatus: OpenCvStatus;
  fps: number;
  canExport: boolean;
  canSnapCamera: boolean;
}

export function Toolbar({
  workspaceMode,
  onChangeWorkspaceMode,
  devices,
  selectedDeviceId,
  onSelectDevice,
  colorMode,
  onToggleColorMode,
  activeInkColor,
  onSelectInkColor,
  onClearPage,
  onNewPage,
  isTextMode,
  onToggleTextMode,
  hasTextBoxes,
  onClearTextBoxes,
  rotation,
  onRotateCcw,
  onRotateCw,
  inkStrength,
  onChangeInkStrength,
  lineThickness,
  onChangeLineThickness,
  edgeTrimPercent,
  onChangeEdgeTrimPercent,
  isCalibrating,
  onToggleCalibrate,
  onResetCorners,
  onSaveSnapshot,
  onSaveLessonPdf,
  onOpenStudentWindow,
  slides,
  slideCount,
  currentSlideIndex,
  onSelectSlide,
  onPrevSlide,
  onNextSlide,
  onDeleteSlide,
  onClearAllSlides,
  onSnapCameraToSlide,
  onUploadSlideFiles,
  revealRect,
  onToggleRevealAll,
  onClearReveal,
  slideFitMode,
  onChangeSlideFitMode,
  isCollapsed,
  onToggleCollapse,
  openCvStatus,
  fps,
  canExport,
  canSnapCamera,
}: ToolbarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const slideGridAnchorRef = useRef<HTMLDivElement>(null);
  const [isSlideGridOpen, setIsSlideGridOpen] = useState<boolean>(false);
  const activeColorDef = VIRTUAL_INK_PALETTE[activeInkColor];

  useEffect(() => {
    if (!isSlideGridOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent): void => {
      if (
        slideGridAnchorRef.current &&
        !slideGridAnchorRef.current.contains(event.target as Node)
      ) {
        setIsSlideGridOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setIsSlideGridOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isSlideGridOpen]);

  useEffect(() => {
    if (workspaceMode !== 'slides' || slideCount === 0) {
      setIsSlideGridOpen(false);
    }
  }, [workspaceMode, slideCount]);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    if (event.target.files && event.target.files.length > 0) {
      onUploadSlideFiles(event.target.files);
      event.target.value = '';
    }
  };

  if (isCollapsed) {
    return (
      <div className="toolbar-collapsed">
        <span
          className="collapsed-color-dot"
          style={{ backgroundColor: activeColorDef.hex }}
          title={`Active Ink: ${activeColorDef.label} (1–4, \`)`}
        />
        <button
          type="button"
          className="toolbar-pill-btn"
          onClick={onToggleCollapse}
          title="Show whiteboard controls"
        >
          Controls
        </button>
      </div>
    );
  }

  return (
    <header className="toolbar" aria-label="Whiteboard controls">
      <div className="toolbar-group">
        <div className="mode-segmented" role="tablist" aria-label="Workspace mode">
          <button
            type="button"
            role="tab"
            aria-selected={workspaceMode === 'live'}
            className={`mode-segment-btn ${workspaceMode === 'live' ? 'is-selected' : ''}`}
            onClick={() => onChangeWorkspaceMode('live')}
          >
            Live Paper
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={workspaceMode === 'slides'}
            className={`mode-segment-btn ${workspaceMode === 'slides' ? 'is-selected' : ''}`}
            onClick={() => onChangeWorkspaceMode('slides')}
          >
            Slide Mode
          </button>
        </div>

        {workspaceMode === 'live' && (
          <select
            id="camera-select"
            className="toolbar-select"
            aria-label="Select camera"
            value={selectedDeviceId}
            onChange={(event) => onSelectDevice(event.target.value)}
            disabled={devices.length === 0}
          >
            {devices.length === 0 ? (
              <option value="">No camera detected</option>
            ) : (
              devices.map((device) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label}
                </option>
              ))
            )}
          </select>
        )}
      </div>

      <div className="toolbar-group">
        {workspaceMode === 'live' ? (
          <>
            <div
              className="ink-color-pill"
              title="Virtual ink colors (keys 1–4, or ` to cycle)"
            >
              <span
                className="ink-active-dot"
                style={{ backgroundColor: activeColorDef.hex }}
              />
              <span className="ink-active-label">{activeColorDef.label}</span>
              <span className="ink-hotkey-hint">1–4 / `</span>
              <div className="ink-swatch-row">
                {VIRTUAL_INK_ORDER.map((colorKey) => {
                  const def = VIRTUAL_INK_PALETTE[colorKey];
                  const isSelected =
                    colorMode === 'bw' && activeInkColor === colorKey;
                  return (
                    <button
                      key={colorKey}
                      type="button"
                      className={`ink-swatch-btn ${isSelected ? 'is-selected' : ''}`}
                      style={{ backgroundColor: def.hex }}
                      onClick={() => onSelectInkColor(colorKey)}
                      title={`${def.label} (${def.hotkey})`}
                      aria-label={`Select ${def.label} ink (${def.hotkey})`}
                    />
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              className="toolbar-btn"
              onClick={onClearPage}
              disabled={!canExport || colorMode !== 'bw'}
              title="Clear accumulated ink for a fresh sheet of paper (C or Backspace)"
            >
              Clear Page
            </button>

            <button
              type="button"
              className={`toolbar-btn ${colorMode === 'color' ? 'is-active' : ''}`}
              onClick={onToggleColorMode}
              title="Switch between Virtual Ink accumulation and Physical Pen Colors"
            >
              {colorMode === 'color' ? 'Physical Colors' : 'Virtual Ink'}
            </button>

            <button
              type="button"
              className={`toolbar-btn ${rotation !== 0 ? 'is-active' : ''}`}
              onClick={onRotateCcw}
              title="Rotate 90° counter-clockwise"
            >
              ↺ 90°
            </button>

            <button
              type="button"
              className={`toolbar-btn ${rotation !== 0 ? 'is-active' : ''}`}
              onClick={onRotateCw}
              title="Rotate 90° clockwise"
            >
              ↻ 90°{rotation !== 0 ? ` (${rotation}°)` : ''}
            </button>

            <SettingsPopover
              inkStrength={inkStrength}
              onChangeInkStrength={onChangeInkStrength}
              lineThickness={lineThickness}
              onChangeLineThickness={onChangeLineThickness}
              edgeTrimPercent={edgeTrimPercent}
              onChangeEdgeTrimPercent={onChangeEdgeTrimPercent}
            />

            <button
              type="button"
              className={`toolbar-btn ${isCalibrating ? 'is-accent' : ''}`}
              onClick={onToggleCalibrate}
              title="Drag 4 corners to align angled paper"
            >
              {isCalibrating ? 'Done Calibrating' : 'Calibrate 4 Corners'}
            </button>

            <button
              type="button"
              className="toolbar-btn"
              onClick={onResetCorners}
              title="Reset corners to full frame"
            >
              Reset Corners
            </button>

            <button
              type="button"
              className="toolbar-btn"
              onClick={onSnapCameraToSlide}
              disabled={!canSnapCamera}
              title="Capture current processed whiteboard frame + text boxes and insert after current slide"
            >
              Snap Camera to Slide
            </button>

            <button
              type="button"
              className="toolbar-btn"
              onClick={onNewPage}
              disabled={!canExport}
              title="Clear live ink, text boxes, and reveal box for a fresh sheet of paper"
            >
              New Page
            </button>

            <button
              type="button"
              className={`toolbar-btn ${revealRect === null ? 'is-active' : 'is-accent'}`}
              onClick={onToggleRevealAll}
              disabled={!canExport}
              title={
                revealRect === null
                  ? 'Show progressive reveal box on live paper'
                  : 'Reveal the entire live page to students'
              }
            >
              {revealRect === null ? 'Reset Reveal' : 'Reveal All'}
            </button>

            <button
              type="button"
              className="toolbar-btn"
              onClick={onClearReveal}
              disabled={!canExport || revealRect === null}
              title="Remove progressive reveal box and show full live page (Esc)"
            >
              Clear Reveal
            </button>

            <div
              className="fit-mode-segmented"
              role="group"
              aria-label="Student Window scale mode"
            >
              <button
                type="button"
                className={`fit-mode-btn ${slideFitMode === 'contain' ? 'is-contain-active' : ''}`}
                onClick={() => onChangeSlideFitMode('contain')}
                title="Show page at original scale in Student Window"
              >
                Original Size
              </button>
              <button
                type="button"
                className={`fit-mode-btn ${slideFitMode === 'fit-width' ? 'is-zoom-active' : ''}`}
                onClick={() => onChangeSlideFitMode('fit-width')}
                title="Zoom cropped reveal box to 100% of Student Window width"
              >
                Zoom Box Width
              </button>
            </div>
          </>
        ) : (
          <>
            <input
              ref={fileInputRef}
              type="file"
              className="hidden-file-input"
              multiple
              accept="image/*,.png,.jpg,.jpeg,.webp,application/pdf,.pdf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.pages"
              onChange={handleFileChange}
            />

            <button
              type="button"
              className="toolbar-btn"
              onClick={() => fileInputRef.current?.click()}
              title="Upload images, PDF, Word (.docx), or Apple Pages (.pages) files"
            >
              Upload Slides
            </button>

            <div ref={slideGridAnchorRef} className="slide-nav-anchor">
              <div className="slide-nav-pill">
                <button
                  type="button"
                  className="slide-nav-btn"
                  onClick={onPrevSlide}
                  disabled={slideCount === 0 || currentSlideIndex <= 0}
                  title="Previous slide (Left Arrow)"
                  aria-label="Previous slide"
                >
                  ◀
                </button>
                <button
                  type="button"
                  className={`slide-counter-btn ${isSlideGridOpen ? 'is-open' : ''}`}
                  onClick={() => setIsSlideGridOpen((prev) => !prev)}
                  disabled={slideCount === 0}
                  title="Click to open slide thumbnail grid"
                  aria-expanded={isSlideGridOpen}
                >
                  {slideCount === 0
                    ? 'No Slides'
                    : `Slide ${currentSlideIndex + 1} / ${slideCount}`}
                </button>
                <button
                  type="button"
                  className="slide-nav-btn"
                  onClick={onNextSlide}
                  disabled={slideCount === 0 || currentSlideIndex >= slideCount - 1}
                  title="Next slide (Right Arrow)"
                  aria-label="Next slide"
                >
                  ▶
                </button>
              </div>

              {isSlideGridOpen && slideCount > 0 && (
                <div
                  className="slide-grid-popover"
                  role="dialog"
                  aria-label="Jump to slide"
                >
                  {slides.map((slide, index) => {
                    const isCurrent = index === currentSlideIndex;
                    return (
                      <button
                        key={slide.id}
                        type="button"
                        className={`slide-thumb-card ${isCurrent ? 'is-active' : ''}`}
                        onClick={() => {
                          onSelectSlide(index);
                          setIsSlideGridOpen(false);
                        }}
                        title={slide.title}
                      >
                        <img
                          className="slide-thumb-img"
                          src={slide.imageDataUrl}
                          alt={slide.title}
                        />
                        <span className="slide-thumb-num">{index + 1}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <button
              type="button"
              className="toolbar-btn"
              onClick={onDeleteSlide}
              disabled={slideCount === 0}
              title="Delete current slide"
            >
              Delete Slide
            </button>

            <button
              type="button"
              className="toolbar-btn"
              onClick={() => {
                if (fileInputRef.current) {
                  fileInputRef.current.value = '';
                }
                onClearAllSlides();
              }}
              disabled={slideCount === 0}
              title="Remove all slides and clear saved deck"
            >
              Clear All Slides
            </button>

            <button
              type="button"
              className={`toolbar-btn ${revealRect === null ? 'is-active' : 'is-accent'}`}
              onClick={onToggleRevealAll}
              disabled={slideCount === 0}
              title={
                revealRect === null
                  ? 'Show progressive reveal box'
                  : 'Reveal the entire slide to students'
              }
            >
              {revealRect === null ? 'Reset Reveal' : 'Reveal All'}
            </button>

            <button
              type="button"
              className="toolbar-btn"
              onClick={onClearReveal}
              disabled={slideCount === 0 || revealRect === null}
              title="Remove progressive reveal box and show full slide (Esc)"
            >
              Clear Reveal
            </button>

            <div
              className="fit-mode-segmented"
              role="group"
              aria-label="Student Window scale mode"
            >
              <button
                type="button"
                className={`fit-mode-btn ${slideFitMode === 'contain' ? 'is-contain-active' : ''}`}
                onClick={() => onChangeSlideFitMode('contain')}
                title="Show slide at original scale in Student Window"
              >
                Original Size
              </button>
              <button
                type="button"
                className={`fit-mode-btn ${slideFitMode === 'fit-width' ? 'is-zoom-active' : ''}`}
                onClick={() => onChangeSlideFitMode('fit-width')}
                title="Zoom slide or cropped reveal box to 100% of Student Window width"
              >
                Zoom Box Width
              </button>
            </div>
          </>
        )}

        <button
          type="button"
          className={`toolbar-btn ${isTextMode ? 'is-accent' : ''}`}
          onClick={onToggleTextMode}
          disabled={!canExport}
          title="Drag on the whiteboard to place a typed text box (T)"
        >
          Text (T)
        </button>

        <button
          type="button"
          className="toolbar-btn"
          onClick={onClearTextBoxes}
          disabled={!hasTextBoxes}
          title="Remove all typed text boxes"
        >
          Clear Text
        </button>

        <button
          type="button"
          className="toolbar-btn toolbar-btn-primary"
          onClick={onSaveSnapshot}
          disabled={!canExport}
          title="Download current whiteboard frame as PNG"
        >
          Save Snapshot PNG
        </button>

        {workspaceMode === 'slides' && (
          <button
            type="button"
            className="toolbar-btn toolbar-btn-primary"
            onClick={onSaveLessonPdf}
            disabled={slideCount === 0}
            title="Export all slides and typed notes into a multi-page PDF"
          >
            Save Lesson PDF
          </button>
        )}

        <button
          type="button"
          className="toolbar-btn"
          onClick={onOpenStudentWindow}
          disabled={!canExport}
          title="Open clean, clutter-free Student View popup for screen sharing"
        >
          Student Window
        </button>
      </div>

      <div className="toolbar-group toolbar-meta">
        <span className={`status-badge status-${openCvStatus}`}>
          {openCvStatus === 'ready'
            ? `${fps} FPS`
            : openCvStatus === 'loading'
              ? 'Loading CV…'
              : 'CV Error'}
        </span>

        <button
          type="button"
          className="toolbar-btn toolbar-btn-ghost"
          onClick={onToggleCollapse}
          title="Hide toolbar for clean screen sharing"
        >
          Hide
        </button>
      </div>
    </header>
  );
}
