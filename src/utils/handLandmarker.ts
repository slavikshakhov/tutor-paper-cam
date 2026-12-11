import {
  FilesetResolver,
  HandLandmarker,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision';

const WASM_BASE_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm';
const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  // Thumb
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  // Index
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  // Middle
  [0, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  // Ring
  [0, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  // Pinky
  [0, 17],
  [17, 18],
  [18, 19],
  [19, 20],
  // Palm cross-connections
  [1, 5],
  [5, 9],
  [9, 13],
  [13, 17],
];

let handLandmarkerPromise: Promise<HandLandmarker | null> | null = null;

/**
 * Singleton async loader for MediaPipe HandLandmarker in VIDEO mode (GPU delegate).
 * Gracefully returns null if offline or unsupported so the whiteboard never breaks.
 */
export function loadHandLandmarker(): Promise<HandLandmarker | null> {
  if (handLandmarkerPromise) {
    return handLandmarkerPromise;
  }

  handLandmarkerPromise = (async (): Promise<HandLandmarker | null> => {
    try {
      const vision = await FilesetResolver.forVisionTasks(WASM_BASE_URL);
      const landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: HAND_MODEL_URL,
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.35,
        minHandPresenceConfidence: 0.35,
        minTrackingConfidence: 0.35,
      });
      return landmarker;
    } catch {
      return null;
    }
  })();

  return handLandmarkerPromise;
}

function drawSleevePolygon(
  ctx: CanvasRenderingContext2D,
  landmarks: readonly NormalizedLandmark[],
  width: number,
  height: number,
  scale: number,
): void {
  const wrist = landmarks[0];
  const indexMcp = landmarks[5];
  const pinkyMcp = landmarks[17];

  const wx = wrist.x * width;
  const wy = wrist.y * height;
  const palmBaseX = ((indexMcp.x + pinkyMcp.x) * 0.5) * width;
  const palmBaseY = ((indexMcp.y + pinkyMcp.y) * 0.5) * height;

  // Direction from palm base (5, 17) out past wrist (0) toward the forearm/sleeve.
  let dirX = wx - palmBaseX;
  let dirY = wy - palmBaseY;
  const len = Math.hypot(dirX, dirY);

  if (len < 1e-3) {
    // Fallback: project toward the nearest outer edge (bottom/right prioritized when close).
    const distLeft = wx;
    const distRight = width - wx;
    const distTop = wy;
    const distBottom = height - wy;
    const minDist = Math.min(distLeft, distRight, distTop, distBottom);
    if (minDist === distBottom) {
      dirX = 0;
      dirY = 1;
    } else if (minDist === distRight) {
      dirX = 1;
      dirY = 0;
    } else if (minDist === distLeft) {
      dirX = -1;
      dirY = 0;
    } else {
      dirX = 0;
      dirY = -1;
    }
  } else {
    dirX /= len;
    dirY /= len;
  }

  // Perpendicular vector for wide sleeve/cuff polygon.
  const perpX = -dirY;
  const perpY = dirX;
  const palmSpan = Math.hypot(
    (indexMcp.x - pinkyMcp.x) * width,
    (indexMcp.y - pinkyMcp.y) * height,
  );
  const halfWristWidth = Math.max(135 * scale, palmSpan * 1.35);
  const halfFarWidth = halfWristWidth * 1.85;
  // Extend at least 250 px past the nearest canvas edges (bottom/right/etc.).
  const extendDist = Math.hypot(width, height) + 250;

  const farCenterX = wx + dirX * extendDist;
  const farCenterY = wy + dirY * extendDist;

  ctx.beginPath();
  ctx.moveTo(
    palmBaseX + perpX * (halfWristWidth * 0.85),
    palmBaseY + perpY * (halfWristWidth * 0.85),
  );
  ctx.lineTo(
    palmBaseX - perpX * (halfWristWidth * 0.85),
    palmBaseY - perpY * (halfWristWidth * 0.85),
  );
  ctx.lineTo(wx - perpX * halfWristWidth, wy - perpY * halfWristWidth);
  ctx.lineTo(
    farCenterX - perpX * halfFarWidth,
    farCenterY - perpY * halfFarWidth,
  );
  ctx.lineTo(
    farCenterX + perpX * halfFarWidth,
    farCenterY + perpY * halfFarWidth,
  );
  ctx.lineTo(wx + perpX * halfWristWidth, wy + perpY * halfWristWidth);
  ctx.closePath();
  ctx.fill();
}

/**
 * Detects hands on sourceCanvas and renders a generous binary occlusion mask
 * (white > 0 = masked hand/sleeve/marker-barrel, black 0 = unmasked paper)
 * onto maskCanvas. Returns null if no hands are currently detected.
 */
export function generateHandOcclusionMask(
  landmarker: HandLandmarker,
  sourceCanvas: HTMLCanvasElement,
  maskCanvas: HTMLCanvasElement,
  timestampMs: number,
  outWidth: number,
  outHeight: number,
): Uint8ClampedArray | null {
  const result = landmarker.detectForVideo(sourceCanvas, timestampMs);
  if (!result.landmarks || result.landmarks.length === 0) {
    return null;
  }

  if (maskCanvas.width !== outWidth || maskCanvas.height !== outHeight) {
    maskCanvas.width = outWidth;
    maskCanvas.height = outHeight;
  }

  const ctx = maskCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return null;
  }

  const scale = Math.max(0.5, outWidth / 1280);
  const jointRadius = Math.round(105 * scale);
  const connectionDiameter = jointRadius * 2;
  const barrelBaseRadius = Math.round(45 * scale);
  const barrelTipRadius = Math.round(22 * scale);
  const barrelForwardLength = 65 * scale;

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, outWidth, outHeight);

  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#ffffff';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = connectionDiameter;

  for (const hand of result.landmarks) {
    // 1. Wide forearm / sleeve extension polygon toward nearest paper edges.
    drawSleevePolygon(ctx, hand, outWidth, outHeight, scale);

    // 2. Thick ~80px-radius capsules along all 21 hand skeleton connections.
    ctx.lineWidth = connectionDiameter;
    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      const lmA = hand[a];
      const lmB = hand[b];
      ctx.moveTo(lmA.x * outWidth, lmA.y * outHeight);
      ctx.lineTo(lmB.x * outWidth, lmB.y * outHeight);
    }
    ctx.stroke();

    // 3. Protective ~80px-radius circles at palm/knuckles and finger joints.
    for (let i = 0; i < hand.length; i += 1) {
      const lm = hand[i];
      ctx.beginPath();
      ctx.arc(
        lm.x * outWidth,
        lm.y * outHeight,
        jointRadius,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }

    // 4. Tapered marker-barrel mask along the vector from index MCP (5) through
    //    the thumb-tip (4) & index-tip (8) pinch point P, extending ~65px forward
    //    (tapering from 45px radius at fingers down to 22px near the marker tip).
    const thumbTip = hand[4];
    const indexMcp = hand[5];
    const indexTip = hand[8];

    const mcpX = indexMcp.x * outWidth;
    const mcpY = indexMcp.y * outHeight;
    const pinchX = ((thumbTip.x + indexTip.x) * 0.5) * outWidth;
    const pinchY = ((thumbTip.y + indexTip.y) * 0.5) * outHeight;

    const vecX = pinchX - mcpX;
    const vecY = pinchY - mcpY;
    const vecLen = Math.hypot(vecX, vecY);

    if (vecLen >= 1e-3) {
      const ux = vecX / vecLen;
      const uy = vecY / vecLen;
      const px = -uy;
      const py = ux;

      // Backward barrel segment from behind index MCP to pinch point P.
      const barrelTailX = mcpX - ux * (40 * scale);
      const barrelTailY = mcpY - uy * (40 * scale);
      ctx.lineWidth = barrelBaseRadius * 2;
      ctx.beginPath();
      ctx.moveTo(barrelTailX, barrelTailY);
      ctx.lineTo(pinchX, pinchY);
      ctx.stroke();

      // Forward tapered capsule from pinch point P (+65px along D).
      const tipX = pinchX + ux * barrelForwardLength;
      const tipY = pinchY + uy * barrelForwardLength;

      ctx.beginPath();
      ctx.moveTo(pinchX + px * barrelBaseRadius, pinchY + py * barrelBaseRadius);
      ctx.lineTo(tipX + px * barrelTipRadius, tipY + py * barrelTipRadius);
      ctx.lineTo(tipX - px * barrelTipRadius, tipY - py * barrelTipRadius);
      ctx.lineTo(pinchX - px * barrelBaseRadius, pinchY - py * barrelBaseRadius);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.arc(pinchX, pinchY, barrelBaseRadius, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(tipX, tipY, barrelTipRadius, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(pinchX, pinchY, barrelBaseRadius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return ctx.getImageData(0, 0, outWidth, outHeight).data;
}
