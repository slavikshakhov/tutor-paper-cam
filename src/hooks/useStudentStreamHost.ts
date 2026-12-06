import { useCallback, useEffect, useRef, type RefObject } from 'react';

export const STUDENT_SYNC_CHANNEL = 'tutoring-whiteboard:student-sync';

export interface StudentSyncMessage {
  type: 'student-ready' | 'stream-ready';
}

export interface WhiteboardHostWindow extends Window {
  __getWhiteboardStream?: () => MediaStream | null;
}

export interface UseStudentStreamHostOptions {
  canvasRef: RefObject<HTMLCanvasElement>;
  isReady: boolean;
}

export function useStudentStreamHost({
  canvasRef,
  isReady,
}: UseStudentStreamHostOptions): { openStudentWindow: () => void } {
  const streamRef = useRef<MediaStream | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    const hostWindow = window as WhiteboardHostWindow;
    hostWindow.__getWhiteboardStream = () => streamRef.current;

    const channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(STUDENT_SYNC_CHANNEL)
        : null;
    channelRef.current = channel;

    if (channel) {
      channel.onmessage = (event: MessageEvent<StudentSyncMessage>) => {
        if (event.data?.type === 'student-ready' && streamRef.current) {
          channel.postMessage({ type: 'stream-ready' } satisfies StudentSyncMessage);
        }
      };
    }

    return () => {
      delete hostWindow.__getWhiteboardStream;
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) {
          track.stop();
        }
        streamRef.current = null;
      }
      channel?.close();
      channelRef.current = null;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!isReady || !canvas || typeof canvas.captureStream !== 'function') {
      return;
    }

    if (!streamRef.current) {
      streamRef.current = canvas.captureStream(30);
    }

    channelRef.current?.postMessage({
      type: 'stream-ready',
    } satisfies StudentSyncMessage);
  }, [canvasRef, isReady]);

  const openStudentWindow = useCallback(() => {
    const canvas = canvasRef.current;
    if (canvas && !streamRef.current && typeof canvas.captureStream === 'function') {
      streamRef.current = canvas.captureStream(30);
    }

    window.open(
      '?view=student',
      'StudentWhiteboard',
      'popup,width=1280,height=720',
    );
  }, [canvasRef]);

  return { openStudentWindow };
}
