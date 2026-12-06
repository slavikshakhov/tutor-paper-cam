import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { SlideFitMode } from '../types/whiteboard';

export const STUDENT_SYNC_CHANNEL = 'tutoring-whiteboard:student-sync';

export type StudentSyncMessage =
  | { type: 'student-ready' }
  | { type: 'stream-ready' }
  | {
      type: 'slide-layout';
      slideFitMode: SlideFitMode;
      scrollTopRatio: number;
    };

export interface WhiteboardHostWindow extends Window {
  __getWhiteboardStream?: () => MediaStream | null;
}

export interface UseStudentStreamHostOptions {
  canvasRef: RefObject<HTMLCanvasElement>;
  isReady: boolean;
  slideFitMode: SlideFitMode;
  scrollTopRatio: number;
}

export function useStudentStreamHost({
  canvasRef,
  isReady,
  slideFitMode,
  scrollTopRatio,
}: UseStudentStreamHostOptions): { openStudentWindow: () => void } {
  const streamRef = useRef<MediaStream | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const layoutRef = useRef<{
    slideFitMode: SlideFitMode;
    scrollTopRatio: number;
  }>({ slideFitMode, scrollTopRatio });

  layoutRef.current = { slideFitMode, scrollTopRatio };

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
        if (event.data?.type === 'student-ready') {
          if (streamRef.current) {
            channel.postMessage({
              type: 'stream-ready',
            } satisfies StudentSyncMessage);
          }
          channel.postMessage({
            type: 'slide-layout',
            slideFitMode: layoutRef.current.slideFitMode,
            scrollTopRatio: layoutRef.current.scrollTopRatio,
          } satisfies StudentSyncMessage);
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

  useEffect(() => {
    channelRef.current?.postMessage({
      type: 'slide-layout',
      slideFitMode,
      scrollTopRatio,
    } satisfies StudentSyncMessage);
  }, [slideFitMode, scrollTopRatio]);

  const openStudentWindow = useCallback(() => {
    const canvas = canvasRef.current;
    if (
      canvas &&
      !streamRef.current &&
      typeof canvas.captureStream === 'function'
    ) {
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
