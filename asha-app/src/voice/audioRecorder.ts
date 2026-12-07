/**
 * Cross-platform voice-note recording & playback helper for CHO Initiative instructions.
 *
 * - Web: uses MediaRecorder + Blob -> base64 upload & HTMLAudioElement playback (with JWT fetch).
 * - Native Android/iOS: optionally delegates to `expo-av` if present in runtime build;
 *   otherwise reports graceful unavailability so offline TTS fallback stays functional.
 */
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { authHeader } from '../api/authSession';
import { BACKEND_BASE_URL } from '../api/syncApi';

export interface RecordedClip {
  base64Audio: string;
  contentType: string;
  durationSec: number;
  previewUri?: string;
}

const HEADERS = { 'ngrok-skip-browser-warning': '1' };
const AUDIO_CACHE_PREFIX = '@nhm_broadcast_audio_v1_';

let mediaRecorder: any = null;
let mediaStream: any = null;
let chunks: any[] = [];
let recordStartedAt = 0;

let nativeRecording: any = null;
let activeHtmlAudio: any = null;
let activeNativeSound: any = null;

function getOptionalExpoAv(): any | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('expo-av')?.Audio ?? null;
  } catch {
    return null;
  }
}

function getOptionalFileSystem(): any | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('expo-file-system');
  } catch {
    return null;
  }
}

export function isAudioRecordingSupported(): boolean {
  if (Platform.OS === 'web') {
    return (
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof (globalThis as any).MediaRecorder !== 'undefined'
    );
  }
  return getOptionalExpoAv() !== null;
}

export async function startAudioRecording(): Promise<{ ok: boolean; reason?: string }> {
  await stopAudioPlayback();
  recordStartedAt = Date.now();

  if (Platform.OS === 'web') {
    if (!isAudioRecordingSupported()) {
      return { ok: false, reason: 'UNSUPPORTED' };
    }
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const RecorderCtor = (globalThis as any).MediaRecorder;
      const preferred =
        typeof RecorderCtor.isTypeSupported === 'function' && RecorderCtor.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : typeof RecorderCtor.isTypeSupported === 'function' && RecorderCtor.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';
      mediaRecorder = preferred ? new RecorderCtor(mediaStream, { mimeType: preferred }) : new RecorderCtor(mediaStream);
      chunks = [];
      mediaRecorder.ondataavailable = (ev: any) => {
        if (ev?.data && ev.data.size > 0) chunks.push(ev.data);
      };
      mediaRecorder.start(250);
      return { ok: true };
    } catch {
      return { ok: false, reason: 'PERMISSION_DENIED' };
    }
  }

  const Audio = getOptionalExpoAv();
  if (!Audio) {
    return { ok: false, reason: 'NATIVE_AUDIO_UNLINKED' };
  }
  try {
    const perm = await Audio.requestPermissionsAsync();
    if (!perm?.granted) return { ok: false, reason: 'PERMISSION_DENIED' };
    await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
    const { recording } = await Audio.Recording.createAsync(Audio.RecordingOptionsPresets.HIGH_QUALITY);
    nativeRecording = recording;
    return { ok: true };
  } catch {
    return { ok: false, reason: 'RECORD_FAILED' };
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error('READ_FAILED'));
    reader.readAsDataURL(blob);
  });
}

export async function stopAudioRecording(): Promise<RecordedClip | null> {
  const durationSec = Math.max(1, Math.round((Date.now() - (recordStartedAt || Date.now())) / 1000));

  if (Platform.OS === 'web') {
    if (!mediaRecorder) return null;
    const recorder = mediaRecorder;
    mediaRecorder = null;
    return new Promise<RecordedClip | null>((resolve) => {
      recorder.onstop = async () => {
        try {
          mediaStream?.getTracks?.().forEach((t: any) => t.stop());
        } catch {}
        mediaStream = null;
        try {
          const mime = String(recorder.mimeType || 'audio/webm').split(';')[0] || 'audio/webm';
          const blob = new Blob(chunks, { type: mime });
          chunks = [];
          const base64Audio = await blobToBase64(blob);
          const previewUri = URL.createObjectURL(blob);
          resolve({ base64Audio, contentType: mime, durationSec, previewUri });
        } catch {
          resolve(null);
        }
      };
      try {
        recorder.stop();
      } catch {
        resolve(null);
      }
    });
  }

  if (!nativeRecording) return null;
  const rec = nativeRecording;
  nativeRecording = null;
  try {
    await rec.stopAndUnloadAsync();
    const uri = rec.getURI();
    if (!uri) return null;
    const FS = getOptionalFileSystem();
    let base64Audio: string | null = null;
    if (FS?.readAsStringAsync) {
      base64Audio = await FS.readAsStringAsync(uri, { encoding: FS.EncodingType?.Base64 || 'base64' });
    }
    if (!base64Audio) {
      const response = await fetch(uri);
      const blob = await response.blob();
      base64Audio = await blobToBase64(blob);
    }
    return { base64Audio, contentType: 'audio/mp4', durationSec, previewUri: uri };
  } catch {
    return null;
  }
}

export async function stopAudioPlayback(): Promise<void> {
  if (activeHtmlAudio) {
    try {
      activeHtmlAudio.pause();
      activeHtmlAudio.src = '';
    } catch {}
    activeHtmlAudio = null;
  }
  if (activeNativeSound) {
    try {
      await activeNativeSound.stopAsync();
      await activeNativeSound.unloadAsync();
    } catch {}
    activeNativeSound = null;
  }
}

export async function playAudioUri(uri: string, onEnd?: () => void): Promise<boolean> {
  await stopAudioPlayback();
  if (Platform.OS === 'web' && typeof (globalThis as any).Audio !== 'undefined') {
    const audio = new (globalThis as any).Audio(uri);
    activeHtmlAudio = audio;
    audio.onended = () => {
      if (activeHtmlAudio === audio) activeHtmlAudio = null;
      onEnd?.();
    };
    audio.onerror = () => {
      if (activeHtmlAudio === audio) activeHtmlAudio = null;
      onEnd?.();
    };
    await audio.play();
    return true;
  }
  const Audio = getOptionalExpoAv();
  if (Audio) {
    const { sound } = await Audio.Sound.createAsync({ uri }, { shouldPlay: true }, (status: any) => {
      if (status?.didJustFinish) {
        stopAudioPlayback().catch(() => {});
        onEnd?.();
      }
    });
    activeNativeSound = sound;
    return true;
  }
  return false;
}

/** Downloads (or loads offline cache for) a broadcast's CHO voice note and plays it. */
export async function playBroadcastVoiceNote(
  broadcastId: number,
  onEnd?: () => void
): Promise<{ played: boolean; reason?: string }> {
  const cacheKey = `${AUDIO_CACHE_PREFIX}${broadcastId}`;
  try {
    let dataUrl: string | null = null;
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/asha/broadcasts/${broadcastId}/audio`, {
        headers: { ...HEADERS, ...authHeader() },
      });
      if (res.ok) {
        const mime = res.headers.get('content-type') || 'audio/mp4';
        const blob = await res.blob();
        const b64 = await blobToBase64(blob);
        dataUrl = `data:${mime};base64,${b64}`;
        await AsyncStorage.setItem(cacheKey, dataUrl).catch(() => {});
      }
    } catch {
      // Offline fallback to locally cached data URL
    }

    if (!dataUrl) {
      dataUrl = await AsyncStorage.getItem(cacheKey);
    }
    if (!dataUrl) {
      return { played: false, reason: 'AUDIO_UNAVAILABLE' };
    }
    let playTarget = dataUrl;
    if (Platform.OS !== 'web') {
      const FS = getOptionalFileSystem();
      const comma = dataUrl.indexOf(',');
      if (FS?.writeAsStringAsync && FS?.cacheDirectory && comma >= 0) {
        const b64Payload = dataUrl.slice(comma + 1);
        const ext = dataUrl.includes('webm') ? 'webm' : 'm4a';
        const fileUri = `${FS.cacheDirectory}nhm_broadcast_${broadcastId}.${ext}`;
        await FS.writeAsStringAsync(fileUri, b64Payload, { encoding: FS.EncodingType?.Base64 || 'base64' });
        playTarget = fileUri;
      }
    }
    const ok = await playAudioUri(playTarget, onEnd);
    return ok ? { played: true } : { played: false, reason: 'PLAYER_UNAVAILABLE' };
  } catch {
    return { played: false, reason: 'PLAY_FAILED' };
  }
}
