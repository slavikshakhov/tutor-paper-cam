import {
  VIRTUAL_INK_ORDER,
  VIRTUAL_INK_PALETTE,
  type CameraDevice,
  type ColorMode,
  type OpenCvStatus,
  type RotationAngle,
  type VirtualInkColor,
} from '../types/whiteboard';
import { SettingsPopover } from './SettingsPopover';

export interface ToolbarProps {
  devices: CameraDevice[];
  selectedDeviceId: string;
  onSelectDevice: (deviceId: string) => void;
  colorMode: ColorMode;
  onToggleColorMode: () => void;
  activeInkColor: VirtualInkColor;
  onSelectInkColor: (color: VirtualInkColor) => void;
  onClearPage: () => void;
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
  isCalibrating: boolean;
  onToggleCalibrate: () => void;
  onResetCorners: () => void;
  onSaveSnapshot: () => void;
  onOpenStudentWindow: () => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  openCvStatus: OpenCvStatus;
  fps: number;
  canExport: boolean;
}

export function Toolbar({
  devices,
  selectedDeviceId,
  onSelectDevice,
  colorMode,
  onToggleColorMode,
  activeInkColor,
  onSelectInkColor,
  onClearPage,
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
  isCalibrating,
  onToggleCalibrate,
  onResetCorners,
  onSaveSnapshot,
  onOpenStudentWindow,
  isCollapsed,
  onToggleCollapse,
  openCvStatus,
  fps,
  canExport,
}: ToolbarProps) {
  const activeColorDef = VIRTUAL_INK_PALETTE[activeInkColor];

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
        <label className="toolbar-select-label" htmlFor="camera-select">
          Camera
        </label>
        <select
          id="camera-select"
          className="toolbar-select"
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
      </div>

      <div className="toolbar-group">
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
          className="toolbar-btn toolbar-btn-primary"
          onClick={onSaveSnapshot}
          disabled={!canExport}
          title="Download current whiteboard frame as PNG"
        >
          Save Snapshot PNG
        </button>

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
