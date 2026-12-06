import { useRef, useState, type DragEvent, type RefObject } from 'react';
import type {
  CornerPoints,
  InkColor,
  OpenCvStatus,
  RevealRect,
  TextBoxAnnotation,
  WorkspaceMode,
} from '../types/whiteboard';
import { CornerCalibrator } from './CornerCalibrator';
import { RevealBoxOverlay } from './RevealBoxOverlay';
import { TextBoxLayer } from './TextBoxLayer';

export interface WhiteboardCanvasProps {
  videoRef: RefObject<HTMLVideoElement>;
  canvasRef: RefObject<HTMLCanvasElement>;
  studentCanvasRef: RefObject<HTMLCanvasElement>;
  workspaceMode: WorkspaceMode;
  hasActiveSlide: boolean;
  onScrollTopRatioChange: (ratio: number) => void;
  revealRect: RevealRect | null;
  onChangeRevealRect: (next: RevealRect | null) => void;
  liveRevealRect: RevealRect | null;
  onChangeLiveRevealRect: (next: RevealRect | null) => void;
  onDropSlideFiles: (files: FileList) => void;
  isStreamReady: boolean;
  cameraError: string | null;
  openCvStatus: OpenCvStatus;
  openCvError: string | null;
  isCalibrating: boolean;
  corners: CornerPoints;
  onChangeCorners: (nextCorners: CornerPoints) => void;
  textBoxes: readonly TextBoxAnnotation[];
  isTextMode: boolean;
  activeInkColor: InkColor;
  onCreateTextBox: (box: TextBoxAnnotation) => void;
  onUpdateTextBox: (id: string, patch: Partial<TextBoxAnnotation>) => void;
  onDeleteTextBox: (id: string) => void;
}

export function WhiteboardCanvas({
  videoRef,
  canvasRef,
  studentCanvasRef,
  workspaceMode,
  hasActiveSlide,
  onScrollTopRatioChange,
  revealRect,
  onChangeRevealRect,
  liveRevealRect,
  onChangeLiveRevealRect,
  onDropSlideFiles,
  isStreamReady,
  cameraError,
  openCvStatus,
  openCvError,
  isCalibrating,
  corners,
  onChangeCorners,
  textBoxes,
  isTextMode,
  activeInkColor,
  onCreateTextBox,
  onUpdateTextBox,
  onDeleteTextBox,
}: WhiteboardCanvasProps) {
  const viewportRef = useRef<HTMLElement>(null);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  const isLiveMode = workspaceMode === 'live';
  const statusError = isLiveMode ? (cameraError ?? openCvError) : null;
  const isWaitingForFeed =
    isLiveMode && !statusError && (!isStreamReady || openCvStatus !== 'ready');

  const handleViewportScroll = (): void => {
    const el = viewportRef.current;
    if (!el) {
      return;
    }
    const maxScroll = el.scrollHeight - el.clientHeight;
    onScrollTopRatioChange(maxScroll > 0 ? el.scrollTop / maxScroll : 0);
  };

  const handleDragOver = (event: DragEvent<HTMLElement>): void => {
    if (workspaceMode !== 'slides') {
      return;
    }
    event.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = (): void => {
    setIsDragOver(false);
  };

  const handleDrop = (event: DragEvent<HTMLElement>): void => {
    if (workspaceMode !== 'slides') {
      return;
    }
    event.preventDefault();
    setIsDragOver(false);
    if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
      onDropSlideFiles(event.dataTransfer.files);
    }
  };

  return (
    <main
      ref={viewportRef}
      className={`whiteboard-viewport ${isDragOver ? 'is-drag-over' : ''}`}
      onScroll={handleViewportScroll}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <video ref={videoRef} className="hidden-video" playsInline muted />
      <canvas ref={studentCanvasRef} className="hidden-student-canvas" />

      <div className="canvas-stage">
        <canvas ref={canvasRef} className="whiteboard-canvas" />

        {isLiveMode && isCalibrating && isStreamReady && (
          <CornerCalibrator
            corners={corners}
            onChangeCorners={onChangeCorners}
          />
        )}

        {isLiveMode && !isCalibrating && isStreamReady && openCvStatus === 'ready' && (
          <RevealBoxOverlay
            revealRect={liveRevealRect}
            onChangeRevealRect={onChangeLiveRevealRect}
            disabled={isTextMode}
          />
        )}

        {!isLiveMode && hasActiveSlide && (
          <RevealBoxOverlay
            revealRect={revealRect}
            onChangeRevealRect={onChangeRevealRect}
            disabled={isTextMode}
          />
        )}

        {((isLiveMode && !isCalibrating && isStreamReady && openCvStatus === 'ready') ||
          !isLiveMode) && (
          <TextBoxLayer
            textBoxes={textBoxes}
            isTextMode={isTextMode}
            activeInkColor={activeInkColor}
            onCreateBox={onCreateTextBox}
            onUpdateBox={onUpdateTextBox}
            onDeleteBox={onDeleteTextBox}
          />
        )}

        {isLiveMode && isCalibrating && isStreamReady && (
          <div className="calibration-hint">
            Drag the 4 corner handles to match your paper edges, then click{' '}
            <strong>Done Calibrating</strong>.
          </div>
        )}

        {!isLiveMode && !hasActiveSlide && (
          <div className="viewport-overlay">
            <div className="viewport-card">
              <strong>No slides in deck</strong>
              <p>
                Drag &amp; drop PNG/JPG/WebP, PDF, or Word (.docx) files here,
                or click <strong>Upload Slides</strong>.
              </p>
            </div>
          </div>
        )}

        {isWaitingForFeed && (
          <div className="viewport-overlay">
            <div className="viewport-card">
              <div className="spinner" aria-hidden="true" />
              <p>
                {openCvStatus !== 'ready'
                  ? 'Initializing OpenCV WASM engine…'
                  : 'Waiting for webcam stream…'}
              </p>
            </div>
          </div>
        )}

        {statusError && (
          <div className="viewport-overlay">
            <div className="viewport-card viewport-card-error">
              <strong>Unable to start whiteboard</strong>
              <p>{statusError}</p>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
