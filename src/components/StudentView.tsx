import { useEffect, useRef, useState } from 'react';
import {
  STUDENT_SYNC_CHANNEL,
  type StudentSyncMessage,
  type WhiteboardHostWindow,
} from '../hooks/useStudentStreamHost';
import type { SlideFitMode } from '../types/whiteboard';

export function StudentView() {
  const viewportRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const [slideFitMode, setSlideFitMode] = useState<SlideFitMode>('contain');
  const [scrollTopRatio, setScrollTopRatio] = useState<number>(0);

  useEffect(() => {
    document.title = 'Whiteboard — Student View';

    const attachStream = (): void => {
      const openerWindow = window.opener as WhiteboardHostWindow | null;
      const stream = openerWindow?.__getWhiteboardStream?.() ?? null;
      const videoEl = videoRef.current;

      if (videoEl && stream && videoEl.srcObject !== stream) {
        videoEl.srcObject = stream;
        void videoEl.play().catch(() => {
          // Autoplay is muted, ignore transient play interruption.
        });
      }
    };

    attachStream();

    const channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(STUDENT_SYNC_CHANNEL)
        : null;

    if (channel) {
      channel.onmessage = (event: MessageEvent<StudentSyncMessage>) => {
        if (event.data?.type === 'stream-ready') {
          attachStream();
        } else if (event.data?.type === 'slide-layout') {
          setSlideFitMode(event.data.slideFitMode);
          setScrollTopRatio(event.data.scrollTopRatio);
        }
      };
      channel.postMessage({
        type: 'student-ready',
      } satisfies StudentSyncMessage);
    }

    return () => {
      channel?.close();
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    };
  }, []);

  useEffect(() => {
    const viewportEl = viewportRef.current;
    if (!viewportEl) {
      return;
    }

    if (slideFitMode !== 'fit-width') {
      viewportEl.scrollTop = 0;
      return;
    }

    const maxScroll = Math.max(
      0,
      viewportEl.scrollHeight - viewportEl.clientHeight,
    );
    viewportEl.scrollTop = Math.round(scrollTopRatio * maxScroll);
  }, [slideFitMode, scrollTopRatio]);

  return (
    <div
      ref={viewportRef}
      className={`student-viewport ${slideFitMode === 'fit-width' ? 'is-fit-width' : ''}`}
    >
      <video
        ref={videoRef}
        className={`student-video ${slideFitMode === 'fit-width' ? 'is-fit-width' : ''}`}
        autoPlay
        playsInline
        muted
      />
    </div>
  );
}
