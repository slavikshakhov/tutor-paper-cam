import { useCallback, useEffect, useRef, useState } from 'react';
import { StudentView } from './components/StudentView';
import { Toolbar } from './components/Toolbar';
import { WhiteboardCanvas } from './components/WhiteboardCanvas';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useStudentStreamHost } from './hooks/useStudentStreamHost';
import { useWebcam } from './hooks/useWebcam';
import { useWhiteboardProcessor } from './hooks/useWhiteboardProcessor';
import {
  DEFAULT_CORNERS,
  DEFAULT_PROCESSING_SETTINGS,
  type CornerPoints,
  type PersistedWhiteboardSettings,
  type ProcessingSettings,
  type RevealRect,
  type RotationAngle,
  type SlideFitMode,
  type SlideItem,
  type TextBoxAnnotation,
  type VirtualInkColor,
  type WorkspaceMode,
} from './types/whiteboard';
import { exportCanvasSnapshot } from './utils/exportSnapshot';
import { createSlideFromDataUrl, importSlideFiles } from './utils/slideImport';
import { clearSlideDeck, loadSlideDeck, saveSlideDeck } from './utils/slideStorage';
import './App.css';

const STORAGE_KEY = 'tutoring-whiteboard:settings:v1';

const DEFAULT_REVEAL_RECT: RevealRect = {
  x: 0.06,
  y: 0.06,
  width: 0.88,
  height: 0.28,
};

function isValidRotation(value: unknown): value is RotationAngle {
  return value === 0 || value === 90 || value === 180 || value === 270;
}

function isValidCorners(value: unknown): value is CornerPoints {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every(
      (pt) =>
        typeof pt === 'object' &&
        pt !== null &&
        typeof (pt as { x?: unknown }).x === 'number' &&
        typeof (pt as { y?: unknown }).y === 'number',
    )
  );
}

function loadInitialSettings(): ProcessingSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return DEFAULT_PROCESSING_SETTINGS;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return DEFAULT_PROCESSING_SETTINGS;
    }
    const record = parsed as Partial<PersistedWhiteboardSettings>;
    return {
      ...DEFAULT_PROCESSING_SETTINGS,
      inkStrength:
        typeof record.inkStrength === 'number'
          ? Math.min(100, Math.max(0, record.inkStrength))
          : DEFAULT_PROCESSING_SETTINGS.inkStrength,
      lineThickness:
        typeof record.lineThickness === 'number'
          ? Math.min(100, Math.max(0, Math.round(record.lineThickness)))
          : DEFAULT_PROCESSING_SETTINGS.lineThickness,
      rotation: isValidRotation(record.rotation)
        ? record.rotation
        : DEFAULT_PROCESSING_SETTINGS.rotation,
      corners: isValidCorners(record.corners)
        ? record.corners
        : DEFAULT_PROCESSING_SETTINGS.corners,
    };
  } catch {
    return DEFAULT_PROCESSING_SETTINGS;
  }
}

function stepRotation(current: RotationAngle, delta: 90 | -90): RotationAngle {
  const next = (((current + delta) % 360) + 360) % 360;
  return next as RotationAngle;
}

function TeacherWhiteboard() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const studentCanvasRef = useRef<HTMLCanvasElement>(null);

  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('live');
  const [settings, setSettings] = useState<ProcessingSettings>(
    loadInitialSettings,
  );
  const [isCalibrating, setIsCalibrating] = useState<boolean>(false);
  const [isToolbarCollapsed, setIsToolbarCollapsed] = useState<boolean>(false);
  const [isTextMode, setIsTextMode] = useState<boolean>(false);
  const [textBoxes, setTextBoxes] = useState<TextBoxAnnotation[]>([]);

  const [slides, setSlides] = useState<SlideItem[]>([]);
  const [currentSlideIndex, setCurrentSlideIndex] = useState<number>(0);
  const [isDeckLoaded, setIsDeckLoaded] = useState<boolean>(false);
  const [revealRect, setRevealRect] = useState<RevealRect | null>(null);
  const [slideFitMode, setSlideFitMode] = useState<SlideFitMode>('contain');
  const [liveRevealRect, setLiveRevealRect] = useState<RevealRect | null>(null);
  const [liveFitMode, setLiveFitMode] = useState<SlideFitMode>('contain');
  const [scrollTopRatio, setScrollTopRatio] = useState<number>(0);
  const [toastNotice, setToastNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!toastNotice) {
      return;
    }
    const timer = window.setTimeout(() => {
      setToastNotice(null);
    }, 6500);
    return () => {
      window.clearTimeout(timer);
    };
  }, [toastNotice]);

  useEffect(() => {
    let cancelled = false;
    void loadSlideDeck().then((deck) => {
      if (cancelled) {
        return;
      }
      setSlides(deck.slides);
      const boundedIndex =
        deck.slides.length === 0
          ? 0
          : Math.min(deck.slides.length - 1, Math.max(0, deck.currentSlideIndex));
      setCurrentSlideIndex(boundedIndex);
      setIsDeckLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isDeckLoaded) {
      return;
    }
    void saveSlideDeck(slides, currentSlideIndex);
  }, [slides, currentSlideIndex, isDeckLoaded]);

  useEffect(() => {
    const payload: PersistedWhiteboardSettings = {
      inkStrength: settings.inkStrength,
      lineThickness: settings.lineThickness,
      rotation: settings.rotation,
      corners: settings.corners,
    };
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota or private browsing errors.
    }
  }, [
    settings.inkStrength,
    settings.lineThickness,
    settings.rotation,
    settings.corners,
  ]);

  const {
    videoRef,
    devices,
    selectedDeviceId,
    setSelectedDeviceId,
    isStreamReady,
    error: cameraError,
  } = useWebcam();

  const activeSlide = slides[currentSlideIndex] ?? null;

  const {
    openCvStatus,
    openCvError,
    fps,
    clearInkLayer,
    captureCameraSnapshotDataUrl,
  } = useWhiteboardProcessor({
    videoRef,
    canvasRef,
    studentCanvasRef,
    isStreamReady,
    isCalibrating,
    workspaceMode,
    activeSlideImageUrl: activeSlide?.imageDataUrl ?? null,
    revealRect,
    slideFitMode,
    liveRevealRect,
    liveFitMode,
    settings,
    textBoxes,
  });

  const isOutputReady =
    workspaceMode === 'slides' ||
    (isStreamReady && openCvStatus === 'ready');

  const activeStudentFitMode: SlideFitMode =
    workspaceMode === 'slides'
      ? slideFitMode
      : liveRevealRect !== null && liveFitMode === 'fit-width'
        ? 'fit-width'
        : 'contain';

  const { openStudentWindow } = useStudentStreamHost({
    canvasRef: studentCanvasRef,
    isReady: isOutputReady,
    slideFitMode: activeStudentFitMode,
    scrollTopRatio: workspaceMode === 'slides' ? scrollTopRatio : 0,
  });

  const handleSelectInkColor = useCallback((activeInkColor: VirtualInkColor) => {
    setSettings((prev) => ({
      ...prev,
      colorMode: 'bw',
      activeInkColor,
    }));
  }, []);

  const handleToggleTextMode = useCallback(() => {
    setIsTextMode((prev) => !prev);
  }, []);

  const handlePrevSlide = useCallback(() => {
    setCurrentSlideIndex((prev) => Math.max(0, prev - 1));
  }, []);

  const handleNextSlide = useCallback(() => {
    setCurrentSlideIndex((prev) =>
      slides.length === 0 ? 0 : Math.min(slides.length - 1, prev + 1),
    );
  }, [slides.length]);

  const handleDeleteSlide = useCallback(() => {
    if (slides.length === 0) {
      return;
    }
    const updatedSlides = slides.filter((_, idx) => idx !== currentSlideIndex);
    const nextIndex =
      updatedSlides.length === 0
        ? 0
        : Math.min(currentSlideIndex, updatedSlides.length - 1);

    setSlides(updatedSlides);
    setCurrentSlideIndex(nextIndex);
    void saveSlideDeck(updatedSlides, nextIndex);
  }, [slides, currentSlideIndex]);

  const handleClearAllSlides = useCallback(() => {
    setSlides([]);
    setCurrentSlideIndex(0);
    setRevealRect(null);
    void clearSlideDeck();
  }, []);

  const handleUploadSlideFiles = useCallback(async (files: FileList) => {
    try {
      const { slides: imported, notices } = await importSlideFiles(files);
      if (notices.length > 0) {
        setToastNotice(notices[0]);
      }
      if (imported.length === 0) {
        return;
      }
      setSlides((prev) => {
        const next = [...prev, ...imported];
        setCurrentSlideIndex(prev.length);
        return next;
      });
      setRevealRect(null);
      setWorkspaceMode('slides');
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to import slide files.';
      setToastNotice(message);
    }
  }, []);

  const handleSnapCameraToSlide = useCallback(() => {
    const dataUrl = captureCameraSnapshotDataUrl();
    if (!dataUrl) {
      return;
    }
    const insertIndex =
      slides.length === 0
        ? 0
        : Math.min(slides.length, currentSlideIndex + 1);
    const newSlide = createSlideFromDataUrl(
      dataUrl,
      `Camera Slide ${slides.length + 1}`,
    );
    const updatedSlides = [
      ...slides.slice(0, insertIndex),
      newSlide,
      ...slides.slice(insertIndex),
    ];

    setSlides(updatedSlides);
    setCurrentSlideIndex(insertIndex);
    setToastNotice(
      `Inserted as Slide ${insertIndex + 1} of ${updatedSlides.length}`,
    );
  }, [captureCameraSnapshotDataUrl, slides, currentSlideIndex]);

  const handleClearReveal = useCallback(() => {
    if (workspaceMode === 'live') {
      setLiveRevealRect(null);
      return;
    }
    setRevealRect(null);
    try {
      window.localStorage.removeItem('tutoring-whiteboard:reveal-rect');
    } catch {
      // Ignore storage access errors.
    }
  }, [workspaceMode]);

  const handleToggleRevealAll = useCallback(() => {
    if (workspaceMode === 'live') {
      setLiveRevealRect((prev) => (prev === null ? DEFAULT_REVEAL_RECT : null));
      return;
    }
    setRevealRect((prev) => (prev === null ? DEFAULT_REVEAL_RECT : null));
  }, [workspaceMode]);

  const handleChangeFitMode = useCallback(
    (nextMode: SlideFitMode) => {
      if (workspaceMode === 'live') {
        setLiveFitMode(nextMode);
        return;
      }
      setSlideFitMode(nextMode);
      setScrollTopRatio(0);
    },
    [workspaceMode],
  );

  const handleCreateTextBox = useCallback((box: TextBoxAnnotation) => {
    setTextBoxes((prev) => [...prev, box]);
  }, []);

  const handleUpdateTextBox = useCallback(
    (id: string, patch: Partial<TextBoxAnnotation>) => {
      setTextBoxes((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      );
    },
    [],
  );

  const handleDeleteTextBox = useCallback((id: string) => {
    setTextBoxes((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleClearTextBoxes = useCallback(() => {
    setTextBoxes([]);
  }, []);

  useKeyboardShortcuts({
    activeInkColor: settings.activeInkColor,
    onSelectInkColor: handleSelectInkColor,
    onClearPage: clearInkLayer,
    onToggleTextMode: handleToggleTextMode,
    workspaceMode,
    onPrevSlide: handlePrevSlide,
    onNextSlide: handleNextSlide,
    onClearReveal: handleClearReveal,
    enabled: !isCalibrating,
  });

  const handleToggleColorMode = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      colorMode: prev.colorMode === 'color' ? 'bw' : 'color',
    }));
  }, []);

  const handleRotateCcw = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      rotation: stepRotation(prev.rotation, -90),
    }));
  }, []);

  const handleRotateCw = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      rotation: stepRotation(prev.rotation, 90),
    }));
  }, []);

  const handleChangeInkStrength = useCallback((inkStrength: number) => {
    setSettings((prev) => ({
      ...prev,
      inkStrength,
    }));
  }, []);

  const handleChangeLineThickness = useCallback((lineThickness: number) => {
    setSettings((prev) => ({
      ...prev,
      lineThickness,
    }));
  }, []);

  const handleChangeCorners = useCallback((corners: CornerPoints) => {
    setSettings((prev) => ({
      ...prev,
      corners,
    }));
  }, []);

  const handleResetCorners = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      corners: DEFAULT_CORNERS,
    }));
  }, []);

  const handleSaveSnapshot = useCallback(() => {
    if (canvasRef.current) {
      exportCanvasSnapshot(canvasRef.current);
    }
  }, []);

  return (
    <div className="app-shell">
      <Toolbar
        workspaceMode={workspaceMode}
        onChangeWorkspaceMode={setWorkspaceMode}
        devices={devices}
        selectedDeviceId={selectedDeviceId}
        onSelectDevice={setSelectedDeviceId}
        colorMode={settings.colorMode}
        onToggleColorMode={handleToggleColorMode}
        activeInkColor={settings.activeInkColor}
        onSelectInkColor={handleSelectInkColor}
        onClearPage={clearInkLayer}
        isTextMode={isTextMode}
        onToggleTextMode={handleToggleTextMode}
        hasTextBoxes={textBoxes.length > 0}
        onClearTextBoxes={handleClearTextBoxes}
        rotation={settings.rotation}
        onRotateCcw={handleRotateCcw}
        onRotateCw={handleRotateCw}
        inkStrength={settings.inkStrength}
        onChangeInkStrength={handleChangeInkStrength}
        lineThickness={settings.lineThickness}
        onChangeLineThickness={handleChangeLineThickness}
        isCalibrating={isCalibrating}
        onToggleCalibrate={() => setIsCalibrating((prev) => !prev)}
        onResetCorners={handleResetCorners}
        onSaveSnapshot={handleSaveSnapshot}
        onOpenStudentWindow={openStudentWindow}
        slides={slides}
        slideCount={slides.length}
        currentSlideIndex={currentSlideIndex}
        onSelectSlide={setCurrentSlideIndex}
        onPrevSlide={handlePrevSlide}
        onNextSlide={handleNextSlide}
        onDeleteSlide={handleDeleteSlide}
        onClearAllSlides={handleClearAllSlides}
        onSnapCameraToSlide={handleSnapCameraToSlide}
        onUploadSlideFiles={(files) => {
          void handleUploadSlideFiles(files);
        }}
        revealRect={workspaceMode === 'live' ? liveRevealRect : revealRect}
        onToggleRevealAll={handleToggleRevealAll}
        onClearReveal={handleClearReveal}
        slideFitMode={workspaceMode === 'live' ? liveFitMode : slideFitMode}
        onChangeSlideFitMode={handleChangeFitMode}
        isCollapsed={isToolbarCollapsed}
        onToggleCollapse={() => setIsToolbarCollapsed((prev) => !prev)}
        openCvStatus={openCvStatus}
        fps={fps}
        canExport={isOutputReady}
        canSnapCamera={isStreamReady && openCvStatus === 'ready'}
      />

      <WhiteboardCanvas
        videoRef={videoRef}
        canvasRef={canvasRef}
        studentCanvasRef={studentCanvasRef}
        workspaceMode={workspaceMode}
        hasActiveSlide={activeSlide !== null}
        onScrollTopRatioChange={setScrollTopRatio}
        revealRect={revealRect}
        onChangeRevealRect={setRevealRect}
        liveRevealRect={liveRevealRect}
        onChangeLiveRevealRect={setLiveRevealRect}
        onDropSlideFiles={(files) => {
          void handleUploadSlideFiles(files);
        }}
        isStreamReady={isStreamReady}
        cameraError={cameraError}
        openCvStatus={openCvStatus}
        openCvError={openCvError}
        isCalibrating={isCalibrating}
        corners={settings.corners}
        onChangeCorners={handleChangeCorners}
        textBoxes={textBoxes}
        isTextMode={isTextMode}
        activeInkColor={settings.activeInkColor}
        onCreateTextBox={handleCreateTextBox}
        onUpdateTextBox={handleUpdateTextBox}
        onDeleteTextBox={handleDeleteTextBox}
      />

      {toastNotice && (
        <div className="toast-banner" role="status" aria-live="polite">
          <span>{toastNotice}</span>
          <button
            type="button"
            className="toast-dismiss-btn"
            onClick={() => setToastNotice(null)}
            aria-label="Dismiss notification"
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}

function isStudentViewMode(): boolean {
  const params = new URLSearchParams(window.location.search);
  return params.get('view') === 'student';
}

function App() {
  if (isStudentViewMode()) {
    return <StudentView />;
  }
  return <TeacherWhiteboard />;
}

export default App;
