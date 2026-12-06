import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { CameraDevice } from '../types/whiteboard';

export interface UseWebcamResult {
  videoRef: RefObject<HTMLVideoElement>;
  devices: CameraDevice[];
  selectedDeviceId: string;
  setSelectedDeviceId: (deviceId: string) => void;
  isStreamReady: boolean;
  error: string | null;
  refreshDevices: () => Promise<void>;
}

function stopMediaStream(stream: MediaStream | null): void {
  if (!stream) {
    return;
  }
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

export function useWebcam(): UseWebcamResult {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [devices, setDevices] = useState<CameraDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [isStreamReady, setIsStreamReady] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const refreshDevices = useCallback(async (): Promise<void> => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      return;
    }

    const allDevices = await navigator.mediaDevices.enumerateDevices();
    const videoInputs: CameraDevice[] = allDevices
      .filter((device) => device.kind === 'videoinput')
      .map((device, index) => ({
        deviceId: device.deviceId,
        label: device.label || `Camera ${index + 1}`,
      }));

    setDevices(videoInputs);
    setSelectedDeviceId((current) => {
      if (current && videoInputs.some((d) => d.deviceId === current)) {
        return current;
      }
      return videoInputs[0]?.deviceId ?? '';
    });
  }, []);

  useEffect(() => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera access is not supported in this browser.');
      return;
    }

    let cancelled = false;

    const startStream = async (): Promise<void> => {
      setIsStreamReady(false);
      setError(null);

      stopMediaStream(streamRef.current);
      streamRef.current = null;

      const videoConstraints: MediaTrackConstraints = {
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 60, min: 24 },
        ...(selectedDeviceId ? { deviceId: { exact: selectedDeviceId } } : {}),
      };

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });

        if (cancelled) {
          stopMediaStream(stream);
          return;
        }

        streamRef.current = stream;
        const videoEl = videoRef.current;

        if (videoEl) {
          videoEl.srcObject = stream;
          await videoEl.play();
        }

        if (!cancelled) {
          setIsStreamReady(true);
          await refreshDevices();
        }
      } catch (err) {
        if (!cancelled) {
          const message =
            err instanceof Error ? err.message : 'Unable to access webcam.';
          setError(message);
          setIsStreamReady(false);
        }
      }
    };

    void startStream();

    return () => {
      cancelled = true;
      stopMediaStream(streamRef.current);
      streamRef.current = null;
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    };
  }, [selectedDeviceId, refreshDevices]);

  useEffect(() => {
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.addEventListener) {
      return;
    }

    const handleDeviceChange = (): void => {
      void refreshDevices();
    };

    mediaDevices.addEventListener('devicechange', handleDeviceChange);
    return () => {
      mediaDevices.removeEventListener('devicechange', handleDeviceChange);
    };
  }, [refreshDevices]);

  return {
    videoRef,
    devices,
    selectedDeviceId,
    setSelectedDeviceId,
    isStreamReady,
    error,
    refreshDevices,
  };
}
