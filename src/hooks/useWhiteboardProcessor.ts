import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { CV, Mat } from '@techstark/opencv-js';
import type {
  OpenCvStatus,
  ProcessingSettings,
  TextBoxAnnotation,
} from '../types/whiteboard';
import {
  accumulateVirtualInk,
  clearInkBuffer,
  createWhiteInkBuffer,
  detectGlobalMotionFreeze,
  extractEnhancedInkMask,
  processWhiteboardFrame,
  renderTextAnnotationsToCanvas,
} from '../utils/imageProcessing';
import { loadOpenCv } from '../utils/opencvLoader';

export interface UseWhiteboardProcessorOptions {
  videoRef: RefObject<HTMLVideoElement>;
  canvasRef: RefObject<HTMLCanvasElement>;
  isStreamReady: boolean;
  isCalibrating: boolean;
  settings: ProcessingSettings;
  textBoxes: readonly TextBoxAnnotation[];
}

export interface UseWhiteboardProcessorResult {
  openCvStatus: OpenCvStatus;
  openCvError: string | null;
  fps: number;
  frameSize: { width: number; height: number };
  clearInkLayer: () => void;
}

const FPS_SAMPLE_INTERVAL_MS = 500;

export function useWhiteboardProcessor({
  videoRef,
  canvasRef,
  isStreamReady,
  isCalibrating,
  settings,
  textBoxes,
}: UseWhiteboardProcessorOptions): UseWhiteboardProcessorResult {
  const cvRef = useRef<CV | null>(null);
  const settingsRef = useRef<ProcessingSettings>(settings);
  const textBoxesRef = useRef<readonly TextBoxAnnotation[]>(textBoxes);
  const isCalibratingRef = useRef<boolean>(isCalibrating);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const persistentInkBufferRef = useRef<ImageData | null>(null);
  const stabilityMapRef = useRef<Uint8Array | null>(null);
  const prevGrayMatRef = useRef<Mat | null>(null);

  const [openCvStatus, setOpenCvStatus] = useState<OpenCvStatus>('loading');
  const [openCvError, setOpenCvError] = useState<string | null>(null);
  const [fps, setFps] = useState<number>(0);
  const [frameSize, setFrameSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  settingsRef.current = settings;
  textBoxesRef.current = textBoxes;
  isCalibratingRef.current = isCalibrating;

  const clearInkLayer = useCallback((): void => {
    if (persistentInkBufferRef.current) {
      clearInkBuffer(persistentInkBufferRef.current, stabilityMapRef.current);
    } else {
      stabilityMapRef.current?.fill(0);
    }

    const outputCanvas = canvasRef.current;
    if (outputCanvas && persistentInkBufferRef.current) {
      const ctx = outputCanvas.getContext('2d');
      if (ctx) {
        ctx.putImageData(persistentInkBufferRef.current, 0, 0);
      }
    }
  }, [canvasRef]);

  useEffect(() => {
    let cancelled = false;
    setOpenCvStatus('loading');
    setOpenCvError(null);

    loadOpenCv()
      .then((cvInstance) => {
        if (cancelled) {
          return;
        }
        cvRef.current = cvInstance;
        setOpenCvStatus('ready');
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        const message =
          err instanceof Error ? err.message : 'Failed to initialize OpenCV WASM.';
        setOpenCvError(message);
        setOpenCvStatus('error');
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (openCvStatus !== 'ready' || !isStreamReady) {
      setFps(0);
      return;
    }

    let animationFrameId = 0;
    let frameCount = 0;
    let lastFpsTimestamp = performance.now();

    const renderFrame = (now: number): void => {
      const video = videoRef.current;
      const outputCanvas = canvasRef.current;
      const cv = cvRef.current;

      if (
        video &&
        outputCanvas &&
        cv &&
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
      ) {
        const srcWidth = video.videoWidth;
        const srcHeight = video.videoHeight;

        if (isCalibratingRef.current) {
          if (
            outputCanvas.width !== srcWidth ||
            outputCanvas.height !== srcHeight
          ) {
            outputCanvas.width = srcWidth;
            outputCanvas.height = srcHeight;
            setFrameSize({ width: srcWidth, height: srcHeight });
          }

          const outputCtx = outputCanvas.getContext('2d');
          if (outputCtx) {
            outputCtx.drawImage(video, 0, 0, srcWidth, srcHeight);
          }
        } else {
          if (!captureCanvasRef.current) {
            captureCanvasRef.current = document.createElement('canvas');
          }
          const captureCanvas = captureCanvasRef.current;
          const captureWidth = Math.min(1280, srcWidth);
          const captureHeight = Math.min(720, srcHeight);
          if (
            captureCanvas.width !== captureWidth ||
            captureCanvas.height !== captureHeight
          ) {
            captureCanvas.width = captureWidth;
            captureCanvas.height = captureHeight;
          }

          const captureCtx = captureCanvas.getContext('2d', {
            willReadFrequently: true,
          });

          if (captureCtx) {
            captureCtx.drawImage(video, 0, 0, captureWidth, captureHeight);
            const imageData = captureCtx.getImageData(
              0,
              0,
              captureWidth,
              captureHeight,
            );
            const currentSettings = settingsRef.current;

            let srcMat: Mat | null = null;
            let processedMat: Mat | null = null;
            let warpedGrayMat: Mat | null = null;
            let inkMaskMat: Mat | null = null;
            let skinMaskMat: Mat | null = null;

            try {
              srcMat = cv.matFromImageData(imageData);

              if (currentSettings.colorMode === 'bw') {
                const extracted = extractEnhancedInkMask(
                  cv,
                  srcMat,
                  currentSettings,
                );
                warpedGrayMat = extracted.warpedGray;
                inkMaskMat = extracted.inkMask;
                skinMaskMat = extracted.skinMask;

                const outW = inkMaskMat.cols;
                const outH = inkMaskMat.rows;

                if (outputCanvas.width !== outW || outputCanvas.height !== outH) {
                  outputCanvas.width = outW;
                  outputCanvas.height = outH;
                  setFrameSize({ width: outW, height: outH });
                }

                if (
                  !persistentInkBufferRef.current ||
                  persistentInkBufferRef.current.width !== outW ||
                  persistentInkBufferRef.current.height !== outH
                ) {
                  persistentInkBufferRef.current = createWhiteInkBuffer(
                    outW,
                    outH,
                  );
                  stabilityMapRef.current = new Uint8Array(outW * outH);
                }

                if (
                  !stabilityMapRef.current ||
                  stabilityMapRef.current.length !== outW * outH
                ) {
                  stabilityMapRef.current = new Uint8Array(outW * outH);
                }

                const isMotionFrozen = detectGlobalMotionFreeze(
                  cv,
                  warpedGrayMat,
                  prevGrayMatRef.current,
                );

                prevGrayMatRef.current?.delete();
                prevGrayMatRef.current = warpedGrayMat;
                warpedGrayMat = null;

                accumulateVirtualInk(
                  cv,
                  inkMaskMat,
                  skinMaskMat,
                  persistentInkBufferRef.current,
                  stabilityMapRef.current,
                  currentSettings.activeInkColor,
                  isMotionFrozen,
                );

                const outputCtx = outputCanvas.getContext('2d');
                if (outputCtx) {
                  outputCtx.putImageData(persistentInkBufferRef.current, 0, 0);
                  renderTextAnnotationsToCanvas(
                    outputCtx,
                    outW,
                    outH,
                    textBoxesRef.current,
                  );
                }
              } else {
                processedMat = processWhiteboardFrame(
                  cv,
                  srcMat,
                  currentSettings,
                );
                const outW = processedMat.cols;
                const outH = processedMat.rows;

                if (outputCanvas.width !== outW || outputCanvas.height !== outH) {
                  outputCanvas.width = outW;
                  outputCanvas.height = outH;
                  setFrameSize({ width: outW, height: outH });
                }

                cv.imshow(outputCanvas, processedMat);
                const outputCtx = outputCanvas.getContext('2d');
                if (outputCtx) {
                  renderTextAnnotationsToCanvas(
                    outputCtx,
                    outW,
                    outH,
                    textBoxesRef.current,
                  );
                }
              }
            } finally {
              srcMat?.delete();
              processedMat?.delete();
              warpedGrayMat?.delete();
              inkMaskMat?.delete();
              skinMaskMat?.delete();
            }
          }
        }

        frameCount += 1;
        const elapsed = now - lastFpsTimestamp;
        if (elapsed >= FPS_SAMPLE_INTERVAL_MS) {
          setFps(Math.round((frameCount * 1000) / elapsed));
          frameCount = 0;
          lastFpsTimestamp = now;
        }
      }

      animationFrameId = window.requestAnimationFrame(renderFrame);
    };

    animationFrameId = window.requestAnimationFrame(renderFrame);

    return () => {
      window.cancelAnimationFrame(animationFrameId);
      prevGrayMatRef.current?.delete();
      prevGrayMatRef.current = null;
    };
  }, [openCvStatus, isStreamReady, videoRef, canvasRef]);

  return {
    openCvStatus,
    openCvError,
    fps,
    frameSize,
    clearInkLayer,
  };
}
