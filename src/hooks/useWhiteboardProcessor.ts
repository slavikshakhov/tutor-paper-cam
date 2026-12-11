import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { HandLandmarker } from '@mediapipe/tasks-vision';
import type { CV, Mat } from '@techstark/opencv-js';
import type {
  OpenCvStatus,
  ProcessingSettings,
  RevealRect,
  SlideFitMode,
  TextBoxAnnotation,
  WorkspaceMode,
} from '../types/whiteboard';
import {
  generateHandOcclusionMask,
  loadHandLandmarker,
} from '../utils/handLandmarker';
import {
  applyHandMaskedInkUpdate,
  clearInkBuffer,
  createWhiteInkBuffer,
  extractEnhancedInkMask,
  processWhiteboardFrame,
  renderSlideToCanvas,
  renderTextAnnotationsToCanvas,
} from '../utils/imageProcessing';
import { loadOpenCv } from '../utils/opencvLoader';

export interface UseWhiteboardProcessorOptions {
  videoRef: RefObject<HTMLVideoElement>;
  canvasRef: RefObject<HTMLCanvasElement>;
  studentCanvasRef: RefObject<HTMLCanvasElement>;
  isStreamReady: boolean;
  isCalibrating: boolean;
  workspaceMode: WorkspaceMode;
  activeSlideImageUrl: string | null;
  revealRect: RevealRect | null;
  slideFitMode: SlideFitMode;
  liveRevealRect: RevealRect | null;
  liveFitMode: SlideFitMode;
  settings: ProcessingSettings;
  textBoxes: readonly TextBoxAnnotation[];
}

export interface UseWhiteboardProcessorResult {
  openCvStatus: OpenCvStatus;
  openCvError: string | null;
  fps: number;
  frameSize: { width: number; height: number };
  clearInkLayer: () => void;
  captureCameraSnapshotDataUrl: () => string | null;
}

const FPS_SAMPLE_INTERVAL_MS = 500;
const SLIDE_OUTPUT_WIDTH = 1280;
const SLIDE_OUTPUT_HEIGHT = 720;

export function useWhiteboardProcessor({
  videoRef,
  canvasRef,
  studentCanvasRef,
  isStreamReady,
  isCalibrating,
  workspaceMode,
  activeSlideImageUrl,
  revealRect,
  slideFitMode,
  liveRevealRect,
  liveFitMode,
  settings,
  textBoxes,
}: UseWhiteboardProcessorOptions): UseWhiteboardProcessorResult {
  const cvRef = useRef<CV | null>(null);
  const settingsRef = useRef<ProcessingSettings>(settings);
  const textBoxesRef = useRef<readonly TextBoxAnnotation[]>(textBoxes);
  const isCalibratingRef = useRef<boolean>(isCalibrating);
  const workspaceModeRef = useRef<WorkspaceMode>(workspaceMode);
  const revealRectRef = useRef<RevealRect | null>(revealRect);
  const slideFitModeRef = useRef<SlideFitMode>(slideFitMode);
  const liveRevealRectRef = useRef<RevealRect | null>(liveRevealRect);
  const liveFitModeRef = useRef<SlideFitMode>(liveFitMode);
  const slideImageRef = useRef<HTMLImageElement | null>(null);

  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const persistentInkBufferRef = useRef<ImageData | null>(null);
  const persistentInkColorRef = useRef<Uint8Array | null>(null);
  const clearMapRef = useRef<Uint8Array | null>(null);
  const handLandmarkerRef = useRef<HandLandmarker | null>(null);
  const handDetectCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const handMaskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastDetectTimestampRef = useRef<number>(0);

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
  workspaceModeRef.current = workspaceMode;
  revealRectRef.current = revealRect;
  slideFitModeRef.current = slideFitMode;
  liveRevealRectRef.current = liveRevealRect;
  liveFitModeRef.current = liveFitMode;

  useEffect(() => {
    if (!activeSlideImageUrl) {
      slideImageRef.current = null;
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (!cancelled) {
        slideImageRef.current = img;
      }
    };
    img.src = activeSlideImageUrl;

    return () => {
      cancelled = true;
    };
  }, [activeSlideImageUrl]);

  const clearInkLayer = useCallback((): void => {
    if (persistentInkBufferRef.current) {
      clearInkBuffer(
        persistentInkBufferRef.current,
        persistentInkColorRef.current,
        clearMapRef.current,
      );
    } else {
      persistentInkColorRef.current?.fill(0);
      clearMapRef.current?.fill(0);
    }

    const outputCanvas = canvasRef.current;
    if (outputCanvas && persistentInkBufferRef.current) {
      const ctx = outputCanvas.getContext('2d');
      if (ctx) {
        ctx.putImageData(persistentInkBufferRef.current, 0, 0);
      }
    }
  }, [canvasRef]);

  const captureCameraSnapshotDataUrl = useCallback((): string | null => {
    if (workspaceModeRef.current === 'live' && canvasRef.current) {
      const c = canvasRef.current;
      if (c.width > 0 && c.height > 0) {
        return c.toDataURL('image/png');
      }
    }

    const video = videoRef.current;
    const cv = cvRef.current;
    if (
      !video ||
      !cv ||
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      video.videoWidth === 0 ||
      video.videoHeight === 0
    ) {
      return null;
    }

    const capW = Math.min(SLIDE_OUTPUT_WIDTH, video.videoWidth);
    const capH = Math.min(SLIDE_OUTPUT_HEIGHT, video.videoHeight);
    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = capW;
    tempCanvas.height = capH;
    const tempCtx = tempCanvas.getContext('2d', { willReadFrequently: true });
    if (!tempCtx) {
      return null;
    }
    tempCtx.drawImage(video, 0, 0, capW, capH);
    const imageData = tempCtx.getImageData(0, 0, capW, capH);

    let srcMat: Mat | null = null;
    let processedMat: Mat | null = null;
    try {
      srcMat = cv.matFromImageData(imageData);
      processedMat = processWhiteboardFrame(cv, srcMat, {
        ...settingsRef.current,
        colorMode: 'color',
      });
      const outCanvas = document.createElement('canvas');
      outCanvas.width = processedMat.cols;
      outCanvas.height = processedMat.rows;
      cv.imshow(outCanvas, processedMat);
      return outCanvas.toDataURL('image/png');
    } finally {
      srcMat?.delete();
      processedMat?.delete();
    }
  }, [canvasRef, videoRef]);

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

    void loadHandLandmarker().then((landmarker) => {
      if (!cancelled) {
        handLandmarkerRef.current = landmarker;
      }
    });

    void loadHandLandmarker().then((landmarker) => {
      if (!cancelled) {
        handLandmarkerRef.current = landmarker;
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const canRunLive = openCvStatus === 'ready' && isStreamReady;
    const canRunSlides = workspaceMode === 'slides';

    if (!canRunLive && !canRunSlides) {
      setFps(0);
      return;
    }

    let animationFrameId = 0;
    let frameCount = 0;
    let lastFpsTimestamp = performance.now();

    const syncCanvasDimensions = (
      canvas: HTMLCanvasElement | null,
      w: number,
      h: number,
    ): void => {
      if (canvas && (canvas.width !== w || canvas.height !== h)) {
        canvas.width = w;
        canvas.height = h;
      }
    };

    const renderFrame = (now: number): void => {
      const outputCanvas = canvasRef.current;
      const studentCanvas = studentCanvasRef.current;

      if (workspaceModeRef.current === 'slides' && outputCanvas) {
        const img = slideImageRef.current;
        const outW = SLIDE_OUTPUT_WIDTH;
        const outH =
          img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0
            ? Math.min(
                4000,
                Math.max(
                  360,
                  Math.round(
                    (SLIDE_OUTPUT_WIDTH * img.naturalHeight) / img.naturalWidth,
                  ),
                ),
              )
            : SLIDE_OUTPUT_HEIGHT;

        if (outputCanvas.width !== outW || outputCanvas.height !== outH) {
          outputCanvas.width = outW;
          outputCanvas.height = outH;
          setFrameSize({ width: outW, height: outH });
        }

        const teacherCtx = outputCanvas.getContext('2d');
        if (teacherCtx) {
          renderSlideToCanvas(
            teacherCtx,
            outW,
            outH,
            slideImageRef.current,
            null,
          );
          renderTextAnnotationsToCanvas(
            teacherCtx,
            outW,
            outH,
            textBoxesRef.current,
          );
        }

        if (studentCanvas) {
          const slideRect = revealRectRef.current;
          const slideFit = slideFitModeRef.current;

          if (slideRect && slideFit === 'fit-width') {
            const srcX = Math.max(0, Math.round(slideRect.x * outW));
            const srcY = Math.max(0, Math.round(slideRect.y * outH));
            const srcW = Math.max(1, Math.round(slideRect.width * outW));
            const srcH = Math.max(1, Math.round(slideRect.height * outH));
            const dstW = SLIDE_OUTPUT_WIDTH;
            const dstH = Math.min(
              4000,
              Math.max(120, Math.round((dstW * srcH) / srcW)),
            );

            syncCanvasDimensions(studentCanvas, dstW, dstH);
            const studentCtx = studentCanvas.getContext('2d');
            if (studentCtx) {
              studentCtx.fillStyle = '#ffffff';
              studentCtx.fillRect(0, 0, dstW, dstH);
              studentCtx.drawImage(
                outputCanvas,
                srcX,
                srcY,
                srcW,
                srcH,
                0,
                0,
                dstW,
                dstH,
              );
            }
          } else {
            syncCanvasDimensions(studentCanvas, outW, outH);
            const studentCtx = studentCanvas.getContext('2d');
            if (studentCtx) {
              renderSlideToCanvas(
                studentCtx,
                outW,
                outH,
                slideImageRef.current,
                slideRect,
              );
              renderTextAnnotationsToCanvas(
                studentCtx,
                outW,
                outH,
                textBoxesRef.current,
              );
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

        animationFrameId = window.requestAnimationFrame(renderFrame);
        return;
      }

      const video = videoRef.current;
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
          const captureWidth = Math.min(SLIDE_OUTPUT_WIDTH, srcWidth);
          const captureHeight = Math.min(SLIDE_OUTPUT_HEIGHT, srcHeight);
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
            let handDetectRgbaMat: Mat | null = null;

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
                handDetectRgbaMat = extracted.handDetectRgba;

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
                  persistentInkColorRef.current = new Uint8Array(outW * outH);
                  clearMapRef.current = new Uint8Array(outW * outH);
                }

                if (
                  !persistentInkColorRef.current ||
                  persistentInkColorRef.current.length !== outW * outH
                ) {
                  persistentInkColorRef.current = new Uint8Array(outW * outH);
                }

                if (
                  !clearMapRef.current ||
                  clearMapRef.current.length !== outW * outH
                ) {
                  clearMapRef.current = new Uint8Array(outW * outH);
                }

                if (!handDetectCanvasRef.current) {
                  handDetectCanvasRef.current = document.createElement('canvas');
                }
                if (!handMaskCanvasRef.current) {
                  handMaskCanvasRef.current = document.createElement('canvas');
                }

                let handMaskData: Uint8ClampedArray | null = null;
                if (handLandmarkerRef.current && handDetectRgbaMat) {
                  const detectCanvas = handDetectCanvasRef.current;
                  const maskCanvas = handMaskCanvasRef.current;
                  if (
                    detectCanvas.width !== handDetectRgbaMat.cols ||
                    detectCanvas.height !== handDetectRgbaMat.rows
                  ) {
                    detectCanvas.width = handDetectRgbaMat.cols;
                    detectCanvas.height = handDetectRgbaMat.rows;
                  }
                  cv.imshow(detectCanvas, handDetectRgbaMat);
                  const detectTs = Math.max(
                    lastDetectTimestampRef.current + 1,
                    Math.round(now),
                  );
                  lastDetectTimestampRef.current = detectTs;
                  handMaskData = generateHandOcclusionMask(
                    handLandmarkerRef.current,
                    detectCanvas,
                    maskCanvas,
                    detectTs,
                    outW,
                    outH,
                  );
                }

                applyHandMaskedInkUpdate(
                  inkMaskMat,
                  handMaskData,
                  persistentInkColorRef.current,
                  clearMapRef.current,
                  persistentInkBufferRef.current,
                  currentSettings.activeInkColor,
                  currentSettings.edgeTrimPercent,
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

              if (studentCanvas) {
                const liveRect = liveRevealRectRef.current;
                const fitMode = liveFitModeRef.current;
                const outW = outputCanvas.width;
                const outH = outputCanvas.height;

                if (!liveRect) {
                  syncCanvasDimensions(studentCanvas, outW, outH);
                  const studentCtx = studentCanvas.getContext('2d');
                  if (studentCtx) {
                    studentCtx.drawImage(outputCanvas, 0, 0);
                  }
                } else if (fitMode === 'fit-width') {
                  const srcX = Math.max(0, Math.round(liveRect.x * outW));
                  const srcY = Math.max(0, Math.round(liveRect.y * outH));
                  const srcW = Math.max(1, Math.round(liveRect.width * outW));
                  const srcH = Math.max(1, Math.round(liveRect.height * outH));
                  const dstW = SLIDE_OUTPUT_WIDTH;
                  const dstH = Math.min(
                    4000,
                    Math.max(120, Math.round((dstW * srcH) / srcW)),
                  );

                  syncCanvasDimensions(studentCanvas, dstW, dstH);
                  const studentCtx = studentCanvas.getContext('2d');
                  if (studentCtx) {
                    studentCtx.fillStyle = '#ffffff';
                    studentCtx.fillRect(0, 0, dstW, dstH);
                    studentCtx.drawImage(
                      outputCanvas,
                      srcX,
                      srcY,
                      srcW,
                      srcH,
                      0,
                      0,
                      dstW,
                      dstH,
                    );
                  }
                } else {
                  syncCanvasDimensions(studentCanvas, outW, outH);
                  const studentCtx = studentCanvas.getContext('2d');
                  if (studentCtx) {
                    studentCtx.fillStyle = '#ffffff';
                    studentCtx.fillRect(0, 0, outW, outH);
                    studentCtx.save();
                    studentCtx.beginPath();
                    studentCtx.rect(
                      liveRect.x * outW,
                      liveRect.y * outH,
                      liveRect.width * outW,
                      liveRect.height * outH,
                    );
                    studentCtx.clip();
                    studentCtx.drawImage(outputCanvas, 0, 0);
                    studentCtx.restore();
                  }
                }
              }
            } finally {
              srcMat?.delete();
              processedMat?.delete();
              warpedGrayMat?.delete();
              inkMaskMat?.delete();
              handDetectRgbaMat?.delete();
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
    };
  }, [
    openCvStatus,
    isStreamReady,
    workspaceMode,
    videoRef,
    canvasRef,
    studentCanvasRef,
  ]);

  return {
    openCvStatus,
    openCvError,
    fps,
    frameSize,
    clearInkLayer,
    captureCameraSnapshotDataUrl,
  };
}
