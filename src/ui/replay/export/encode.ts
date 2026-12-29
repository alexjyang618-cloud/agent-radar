/**
 * Renders a clip frame by frame and encodes it. Not a screen recording: the
 * clock is stepped, so a slow machine takes longer but never drops a frame.
 */

import { ArrayBufferTarget as Mp4Target, Muxer as Mp4Muxer } from 'mp4-muxer';
import { ArrayBufferTarget as WebmTarget, Muxer as WebmMuxer } from 'webm-muxer';
import { CLIP_SECONDS } from '../../../core/timeline/clip';
import type { ChartRenderer } from '../../map/api';
import { loadFonts, palette } from '../palette';
import { CLIP_HEIGHT, CLIP_SCALE, CLIP_WIDTH, createComposer, type ClipSpec } from './compose';

export interface ClipFormat {
  config: VideoEncoderConfig;
  container: 'mp4' | 'webm';
  /** "H.264" or "VP9". */
  name: string;
  fps: number;
}

export interface ClipResult {
  bytes: Uint8Array;
  format: ClipFormat;
  frames: number;
  /** Wall time spent rendering and encoding. */
  tookMs: number;
}

const H264 = ['avc1.64002A', 'avc1.4D402A', 'avc1.42E02A'];
const VP9 = ['vp09.00.41.08'];
/** The software encoder takes a few seconds longer and keeps the dark flat tints much closer to the original. */
const ENCODERS: readonly HardwareAcceleration[] = ['prefer-software', 'no-preference'];
/**
 * About 7 MB for a clip, light enough to post. The chart is flat tints and thin
 * lines, which hold up at this rate; doubling it changes nothing you can see.
 */
const BITRATE = 4_000_000;
/** Whole pictures are the heaviest frames. A 15-second clip needs few places to seek to. */
const KEY_SECONDS = 5;
const QUEUE = 8;

/** The best format this machine can encode, or null if it can do none. */
export async function findFormat(): Promise<ClipFormat | null> {
  if (typeof VideoEncoder === 'undefined') return null;
  for (const [codecs, container, name] of [
    [H264, 'mp4', 'H.264'],
    [VP9, 'webm', 'VP9'],
  ] as const) {
    for (const fps of [60, 30]) {
      for (const { codec, hardwareAcceleration } of codecs.flatMap((c) => ENCODERS.map((e) => ({ codec: c, hardwareAcceleration: e })))) {
        const config: VideoEncoderConfig = {
          codec,
          width: CLIP_WIDTH,
          height: CLIP_HEIGHT,
          bitrate: BITRATE,
          framerate: fps,
          latencyMode: 'quality',
          hardwareAcceleration,
          ...(container === 'mp4' ? { avc: { format: 'avc' as const } } : {}),
        };
        try {
          if ((await VideoEncoder.isConfigSupported(config)).supported) return { config, container, name, fps };
        } catch {
          // An encoder that rejects the question cannot answer it either.
        }
      }
    }
  }
  return null;
}

/** Give the window a turn. A message, not a timer, because timers are throttled when the window is hidden. */
function breathe(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

export async function encodeClip(
  createRenderer: () => ChartRenderer,
  spec: ClipSpec,
  format: ClipFormat,
  onFrame: (done: number, total: number, canvas: OffscreenCanvas) => void,
  signal: AbortSignal,
): Promise<ClipResult> {
  await loadFonts();
  const started = performance.now();
  const frames = CLIP_SECONDS * format.fps;
  const canvas = new OffscreenCanvas(CLIP_WIDTH, CLIP_HEIGHT);
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('No canvas');

  const size = { width: CLIP_WIDTH, height: CLIP_HEIGHT };
  const muxer =
    format.container === 'mp4'
      ? new Mp4Muxer({
          target: new Mp4Target(),
          video: { codec: 'avc', ...size, frameRate: format.fps },
          fastStart: 'in-memory',
        })
      : new WebmMuxer({ target: new WebmTarget(), video: { codec: 'V_VP9', ...size, frameRate: format.fps } });

  let encoded = 0;
  let failure: unknown = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      try {
        muxer.addVideoChunk(chunk, meta);
        encoded++;
      } catch (e) {
        failure ??= e;
      }
    },
    error: (e) => {
      failure ??= e;
    },
  });

  const renderer = createRenderer();
  try {
    encoder.configure(format.config);
    // Fonts and saved airport sites must be in before the first frame is drawn.
    await renderer.ready();
    const composer = createComposer(renderer, spec, palette());
    for (let i = 0; i < frames; i++) {
      signal.throwIfAborted();
      if (failure) throw failure;
      composer.draw(ctx, i / frames, CLIP_SCALE);
      const at = (n: number) => Math.round((n * 1_000_000) / format.fps);
      const frame = new VideoFrame(canvas, { timestamp: at(i), duration: at(i + 1) - at(i) });
      encoder.encode(frame, { keyFrame: i % (format.fps * KEY_SECONDS) === 0 });
      frame.close();
      // Counted when they come out of the encoder, not when they go in.
      onFrame(encoded, frames, canvas);
      do await breathe();
      while (encoder.encodeQueueSize > QUEUE && !failure && !signal.aborted);
    }
    await encoder.flush();
    onFrame(encoded, frames, canvas);
    signal.throwIfAborted();
    if (failure) throw failure;
    muxer.finalize();
  } finally {
    if (encoder.state !== 'closed') encoder.close();
    renderer.dispose();
  }
  return {
    bytes: new Uint8Array(muxer.target.buffer),
    format,
    frames,
    tookMs: performance.now() - started,
  };
}
