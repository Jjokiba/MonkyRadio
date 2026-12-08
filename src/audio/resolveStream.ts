import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import type { Readable } from 'node:stream';
import { config } from '../config.js';
import { fetchStreamUrl } from '../radiogarden/client.js';

const ffmpegPath = config.ffmpegPath || (createRequire(import.meta.url)('ffmpeg-static') as string | null) || 'ffmpeg';

const START_TIMEOUT_MS = 15_000;

export interface LiveStream {
  /** Ogg/Opus audio, ready for Discord without re-encoding in Node. */
  audio: Readable;
  stop(): void;
}

/** The station itself does not work (as opposed to Radio Garden being down). */
export class StationError extends Error {}

/** Resolves the station's current URL and waits until ffmpeg delivers audio. */
export async function openStation(channelId: string, signal?: AbortSignal): Promise<LiveStream> {
  const url = await fetchStreamUrl(channelId);
  signal?.throwIfAborted();
  if (!url || !/^https?:\/\//i.test(url)) throw new StationError('No stream URL');

  const ffmpeg = spawn(
    ffmpegPath,
    [
      '-hide_banner', '-loglevel', 'error', '-nostdin',
      // Stream hosts are third parties: never let a playlist point at local files.
      '-protocol_whitelist', 'http,https,tcp,tls,crypto,httpproxy,data',
      '-user_agent', config.userAgent,
      '-icy', '0', // No "now playing" metadata mixed into the audio.
      '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5',
      '-rw_timeout', '15000000',
      '-analyzeduration', '1000000', // Microseconds. The default of 5 s delays the start.
      '-i', url,
      '-map', '0:a:0', '-ac', '2', '-ar', '48000',
      '-c:a', 'libopus', '-b:a', '96k', '-frame_duration', '20',
      '-f', 'ogg', '-page_duration', '20000', '-flush_packets', '1',
      'pipe:1',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );
  let log = '';
  ffmpeg.stderr.on('data', (chunk: Buffer) => (log = (log + chunk).slice(-500)));
  ffmpeg.stdout.on('error', () => {}); // The pipe breaks when the player drops the stream.
  const stop = () => void ffmpeg.kill('SIGKILL');

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new StationError('Timed out waiting for audio')), START_TIMEOUT_MS);
      const onAbort = () => finish(() => reject(signal!.reason));
      const finish = (settle: () => void) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        settle();
      };
      signal?.addEventListener('abort', onAbort);
      ffmpeg.on('error', (error) => finish(() => reject(error))); // ffmpeg missing: not the station's fault.
      ffmpeg.once('close', () => finish(() => reject(new StationError(log.trim() || 'ffmpeg exited without audio'))));
      ffmpeg.stdout.once('readable', () => {
        // "readable" also fires at the end of an empty stream.
        if (ffmpeg.stdout.readableLength > 0) finish(resolve);
      });
    });
  } catch (error) {
    stop();
    throw error;
  }
  return { audio: ffmpeg.stdout, stop };
}
