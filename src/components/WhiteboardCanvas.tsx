import type { RefObject } from 'react';
import type {
  CornerPoints,
  InkColor,
  OpenCvStatus,
  TextBoxAnnotation,
} from '../types/whiteboard';
import { CornerCalibrator } from './CornerCalibrator';
import { TextBoxLayer } from './TextBoxLayer';

export interface WhiteboardCanvasProps {
  videoRef: RefObject<HTMLVideoElement>;
  canvasRef: RefObject<HTMLCanvasElement>;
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
  const statusError = cameraError ?? openCvError;
  const isWaitingForFeed = !statusError && (!isStreamReady || openCvStatus !== 'ready');

  return (
    <main className="whiteboard-viewport">
      <video ref={videoRef} className="hidden-video" playsInline muted />

      <div className="canvas-stage">
        <canvas ref={canvasRef} className="whiteboard-canvas" />

        {isCalibrating && isStreamReady && (
          <CornerCalibrator
            corners={corners}
            onChangeCorners={onChangeCorners}
          />
        )}

        {!isCalibrating && isStreamReady && openCvStatus === 'ready' && (
          <TextBoxLayer
            textBoxes={textBoxes}
            isTextMode={isTextMode}
            activeInkColor={activeInkColor}
            onCreateBox={onCreateTextBox}
            onUpdateBox={onUpdateTextBox}
            onDeleteBox={onDeleteTextBox}
          />
        )}

        {isCalibrating && isStreamReady && (
          <div className="calibration-hint">
            Drag the 4 corner handles to match your paper edges, then click{' '}
            <strong>Done Calibrating</strong>.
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
