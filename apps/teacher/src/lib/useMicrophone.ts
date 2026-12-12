import { useCallback } from 'react';
import { useMicrophone as useSharedMicrophone, type UploadChunk } from '@saha/ui/microphone';
import { api } from './api';

export type { MicState, MicrophoneControls } from '@saha/ui/microphone';

/** The teacher's live-class microphone: chunks go to the session's Whisper captions. */
export function useMicrophone(sessionId: number, sessionEnded: boolean) {
  const upload = useCallback<UploadChunk>(
    (blob, options) => api.uploadAudio(sessionId, blob, options),
    [sessionId],
  );
  return useSharedMicrophone(upload, sessionEnded);
}
