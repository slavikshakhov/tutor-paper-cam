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
  type RotationAngle,
  type TextBoxAnnotation,
  type VirtualInkColor,
} from './types/whiteboard';
import { exportCanvasSnapshot } from './utils/exportSnapshot';
import './App.css';

const STORAGE_KEY = 'tutoring-whiteboard:settings:v1';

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

  const [settings, setSettings] = useState<ProcessingSettings>(
    loadInitialSettings,
  );
  const [isCalibrating, setIsCalibrating] = useState<boolean>(false);
  const [isToolbarCollapsed, setIsToolbarCollapsed] = useState<boolean>(false);
  const [isTextMode, setIsTextMode] = useState<boolean>(false);
  const [textBoxes, setTextBoxes] = useState<TextBoxAnnotation[]>([]);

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

  const { openCvStatus, openCvError, fps, clearInkLayer } =
    useWhiteboardProcessor({
      videoRef,
      canvasRef,
      isStreamReady,
      isCalibrating,
      settings,
      textBoxes,
    });

  const { openStudentWindow } = useStudentStreamHost({
    canvasRef,
    isReady: isStreamReady && openCvStatus === 'ready',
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
        isCollapsed={isToolbarCollapsed}
        onToggleCollapse={() => setIsToolbarCollapsed((prev) => !prev)}
        openCvStatus={openCvStatus}
        fps={fps}
        canExport={isStreamReady && openCvStatus === 'ready'}
      />

      <WhiteboardCanvas
        videoRef={videoRef}
        canvasRef={canvasRef}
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
