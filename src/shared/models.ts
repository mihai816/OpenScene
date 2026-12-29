import type { TextToSpeechProviderId } from './providerSeams';

export type AppErrorCode =
  | 'SOURCE_STALE'
  | 'SOURCE_NOT_FOUND'
  | 'SOURCE_UNAVAILABLE'
  | 'PROFILE_NOT_FOUND'
  | 'JOB_NOT_FOUND'
  | 'PROJECT_NOT_FOUND'
  | 'ASSET_NOT_FOUND'
  | 'AUDIO_NOT_FOUND'
  | 'AUDIO_EXTRACTION_UNAVAILABLE'
  | 'TTS_UNAVAILABLE'
  | 'TTS_RESULT_UNAVAILABLE' | 'EXPORT_RESULT_UNAVAILABLE'
  | 'INVALID_INPUT'
  | 'FONT_UNAVAILABLE'
  | 'PERMISSION_DENIED'
  | 'RECORDER_UNAVAILABLE' | 'EXPORT_UNAVAILABLE'
  /* The cut itself cannot be rendered, as opposed to the runtime being absent. */
  | 'EXPORT_REFUSED'
  | 'SESSION_NOT_FOUND'
  | 'SESSION_CLOSED'
  | 'FILE_WRITE_FAILED'
  | 'UNKNOWN_ERROR';

export interface AppError {
  code: AppErrorCode;
  message: string;
}

export type ApiResponse<T> = { ok: true; value: T } | { ok: false; error: AppError };

/**
 * The platform strings the app branches on, declared here rather than borrowed
 * from NodeJS.Platform. This is shared code: it is typechecked by the mobile app
 * too, where Node's global type namespace does not exist, and borrowing from it
 * made the shared core quietly depend on a Node type environment.
 */
export type HostPlatform =
  | 'aix'
  | 'android'
  | 'darwin'
  | 'freebsd'
  | 'haiku'
  | 'ios'
  | 'linux'
  | 'openbsd'
  | 'sunos'
  | 'win32'
  | 'cygwin'
  | 'netbsd';

export const ALLOWED_AUDIO_MIME_TYPES = ['audio/webm', 'audio/webm;codecs=opus', 'audio/wav', 'audio/mpeg'] as const;

export type AllowedAudioMimeType = (typeof ALLOWED_AUDIO_MIME_TYPES)[number];


export type GeneratedAudioAssetMetadata = {
  readonly id: string;
  readonly jobId: string;
  readonly voiceProfileId: string;
  readonly provider: TextToSpeechProviderId;
  readonly modelId: string;
  readonly mimeType: AllowedAudioMimeType;
  readonly byteLength: number;
  readonly durationMs: number;
  readonly sampleRateHz: number;
  readonly channelCount: number;
  readonly language: string;
  readonly createdAt: string;
};
