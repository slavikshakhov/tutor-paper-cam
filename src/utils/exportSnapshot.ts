function padTwo(value: number): string {
  return String(value).padStart(2, '0');
}

function buildTimestamp(): string {
  const now = new Date();
  const datePart = `${now.getFullYear()}-${padTwo(now.getMonth() + 1)}-${padTwo(now.getDate())}`;
  const timePart = `${padTwo(now.getHours())}-${padTwo(now.getMinutes())}-${padTwo(now.getSeconds())}`;
  return `${datePart}_${timePart}`;
}

/**
 * Downloads the current processed canvas contents as a timestamped PNG file.
 */
export function exportCanvasSnapshot(
  canvas: HTMLCanvasElement,
  filenamePrefix = 'whiteboard',
): boolean {
  if (canvas.width === 0 || canvas.height === 0) {
    return false;
  }

  const dataUrl = canvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `${filenamePrefix}_${buildTimestamp()}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  return true;
}
