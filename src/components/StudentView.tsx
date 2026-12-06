import { useEffect, useRef } from 'react';
import {
  STUDENT_SYNC_CHANNEL,
  type StudentSyncMessage,
  type WhiteboardHostWindow,
} from '../hooks/useStudentStreamHost';

export function StudentView() {
  const videoRef = useRef<HTMLVideoElement>(null);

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

  return (
    <div className="student-viewport">
      <video
        ref={videoRef}
        className="student-video"
        autoPlay
        playsInline
        muted
      />
    </div>
  );
}
