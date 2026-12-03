import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import GuideVideoGroup from '../models/GuideVideoGroup';
import { uploadGuideVideoObject, deleteGuideVideoObject } from './uploadService';

/**
 * Compression of video-guide uploads.
 *
 * What the Super Admin uploads is a screen recording straight out of an editor:
 * 15-25 MB for two minutes, with the index at the END of the file, so a browser
 * has to fetch the whole thing before the first frame plays. Every upload is
 * re-encoded with ffmpeg before it is stored:
 *
 *  - H.264 (High) + AAC in MP4: the one combination every browser and phone plays.
 *  - Constant quality (CRF 24, preset medium). The encoder spends bits where the
 *    picture needs them instead of holding a bitrate. On the reference recordings
 *    this is 45-60% smaller at SSIM 0.997-0.998 against the upload, i.e. no
 *    difference a viewer can see. Resolution and frame rate are kept (capped at
 *    1920 wide / 30 fps, which the recordings already are).
 *  - `+faststart` moves the index to the front, so playback starts on the first
 *    bytes and seeking is a range request. This, more than the size, is what
 *    removes the wait before a video starts.
 *
 * A file that would come out LARGER than it went in (already tightly encoded) is
 * not re-encoded: the original streams are kept and only the index is moved.
 *
 * Encoding takes tens of seconds, so it runs after the upload request has been
 * answered, one video at a time, in this process. The video is `processing`
 * until it finishes and only `ready` videos are shown to Mahallu admins.
 *
 * The encode shares a small container with the API, so it is held to a budget.
 * Left to itself ffmpeg starts a thread per core it can SEE, and in a container
 * that is the host's cores, not the container's share: on an 8-core machine a
 * 1080p encode peaked at ~750 MB, which got the API container killed mid-encode
 * in production. With one decoder thread, GUIDE_VIDEO_THREADS (default 2)
 * encoder threads and a 20-frame lookahead it peaks at ~300 MB, with the same
 * quality and size. It also runs at the lowest CPU priority, so the API keeps
 * answering requests (and the platform's health check) while a video encodes.
 */

/** Encoder threads: GUIDE_VIDEO_THREADS when set (1-8), otherwise 2. */
export const encoderThreads = (): number => {
  const configured = Number(process.env.GUIDE_VIDEO_THREADS);
  return Number.isInteger(configured) && configured >= 1 && configured <= 8 ? configured : 2;
};

/** The ffmpeg binary: FFMPEG_PATH when the host provides its own, otherwise the one bundled by ffmpeg-static. */
export const ffmpegBinary = (): string => {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const bundled = require('ffmpeg-static') as string | null;
  if (!bundled) throw new Error('ffmpeg is not available on this platform; set FFMPEG_PATH');
  return bundled;
};

/** Where multer writes uploads and ffmpeg writes its output. Files here live for one job. */
export const VIDEO_TMP_DIR = path.join(os.tmpdir(), 'zaad-guide-videos');

export interface VideoInfo {
  durationSec?: number;
  width?: number;
  height?: number;
  videoCodec?: string;
  audioCodec?: string;
}

/**
 * Reads duration, picture size and codecs out of ffmpeg's own description of a file
 * (`Duration: 00:02:10.20` / `Stream #0:0: Video: h264 (High) ..., 1920x1080 ...`).
 */
export const parseVideoInfo = (ffmpegOutput: string): VideoInfo => {
  const info: VideoInfo = {};
  const duration = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(ffmpegOutput);
  if (duration) {
    info.durationSec = Math.round(Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]));
  }
  const video = /Stream #[^\n]*Video:\s*(\w+)[^\n]*?\b(\d{2,5})x(\d{2,5})\b/.exec(ffmpegOutput);
  if (video) {
    info.videoCodec = video[1];
    info.width = Number(video[2]);
    info.height = Number(video[3]);
  }
  const audio = /Stream #[^\n]*Audio:\s*(\w+)/.exec(ffmpegOutput);
  if (audio) info.audioCodec = audio[1];
  return info;
};

/** The encode itself. Exported so a test can pin the settings the header comment promises. */
export const compressArgs = (input: string, output: string): string[] => [
  // Memory budget (see the header): one thread to decode and to scale, a few to encode, a short lookahead.
  '-y', '-filter_threads', '1', '-threads', '1', '-i', input,
  '-map', '0:v:0', '-map', '0:a:0?',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '24', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
  '-threads', String(encoderThreads()), '-x264-params', 'rc-lookahead=20',
  // Never upscale; an odd width is rounded down because H.264 4:2:0 needs even dimensions.
  '-vf', "scale='trunc(min(1920,iw)/2)*2':-2",
  '-fpsmax', '30',
  // A keyframe every 5 s at 30 fps: seeking lands close to where the viewer clicked.
  '-g', '150',
  '-c:a', 'aac', '-b:a', '96k', '-ac', '2',
  '-movflags', '+faststart',
  output,
];

const runFfmpeg = (args: string[]): Promise<{ code: number | null; output: string }> =>
  new Promise((resolve, reject) => {
    const child = spawn(ffmpegBinary(), ['-hide_banner', '-nostdin', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    try {
      // Lowest priority: the API process comes first whenever both want the CPU.
      if (child.pid) os.setPriority(child.pid, 19);
    } catch {
      /* not permitted on this host: the encode still runs, at normal priority */
    }
    let output = '';
    child.stderr.on('data', (chunk: Buffer) => {
      // Progress lines are endless; the description of the file and any error are at the two ends.
      output = (output + chunk.toString('utf8')).slice(-64_000);
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, output }));
  });

/** `ffmpeg -i file` with no output exits non-zero by design; its description of the file is what is wanted. */
const probe = async (file: string): Promise<VideoInfo> => parseVideoInfo((await runFfmpeg(['-i', file])).output);

const remove = (file: string) => fs.promises.unlink(file).catch(() => undefined);

export interface CompressedVideo {
  videoPath: string;
  posterPath?: string;
  info: VideoInfo;
  bytes: number;
}

/**
 * Compresses `input` and writes a poster frame next to it. The caller owns (and deletes) the
 * returned files. Throws when the upload is not a video ffmpeg can read.
 */
export const compressVideo = async (input: string): Promise<CompressedVideo> => {
  const base = input.replace(/\.[^./\\]+$/, '');
  const videoPath = `${base}.out.mp4`;
  const posterPath = `${base}.poster.jpg`;

  const source = await probe(input);
  if (!source.videoCodec) throw new Error('not a readable video');

  const encode = await runFfmpeg(compressArgs(input, videoPath));
  if (encode.code !== 0) {
    await remove(videoPath);
    throw new Error(`ffmpeg exited ${encode.code}: ${encode.output.slice(-600)}`);
  }

  const [inputSize, outputSize] = await Promise.all([fs.promises.stat(input), fs.promises.stat(videoPath)]);
  // Already tightly encoded: keep the original streams, only move the index to the front.
  if (outputSize.size >= inputSize.size && source.videoCodec === 'h264' && (!source.audioCodec || source.audioCodec === 'aac')) {
    const remuxPath = `${base}.remux.mp4`;
    const remux = await runFfmpeg(['-y', '-i', input, '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-movflags', '+faststart', remuxPath]);
    if (remux.code === 0) await fs.promises.rename(remuxPath, videoPath);
    else await remove(remuxPath);
  }

  const info = await probe(videoPath);
  // A frame a little way in: the first frame of a recording is often a blank or loading screen.
  const posterAt = Math.max(0, Math.min(3, (info.durationSec ?? 0) / 2));
  const poster = await runFfmpeg([
    '-y', '-ss', String(posterAt), '-i', videoPath, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', posterPath,
  ]);
  const hasPoster = poster.code === 0 && fs.existsSync(posterPath);
  if (!hasPoster) await remove(posterPath);

  return { videoPath, posterPath: hasPoster ? posterPath : undefined, info, bytes: (await fs.promises.stat(videoPath)).size };
};

/** Writes fields of one embedded video; a field given as `undefined` is removed. */
const setVideo = (videoId: unknown, fields: Record<string, unknown>) => {
  const set: Record<string, unknown> = {};
  const unset: Record<string, 1> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) unset[`videos.$.${key}`] = 1;
    else set[`videos.$.${key}`] = value;
  }
  return GuideVideoGroup.updateOne(
    { 'videos._id': videoId },
    { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) }
  );
};

const FAILED_MESSAGE = "We couldn't process this video. Please check the file plays on your computer and upload it again.";

const processUpload = async (videoId: string, uploadPath: string): Promise<void> => {
  const made: string[] = [];
  const stored: string[] = [];
  try {
    const result = await compressVideo(uploadPath);
    made.push(result.videoPath, ...(result.posterPath ? [result.posterPath] : []));

    const video = await uploadGuideVideoObject(await fs.promises.readFile(result.videoPath), 'mp4', 'video/mp4');
    stored.push(video.key);
    let poster: { key: string; url: string } | undefined;
    if (result.posterPath) {
      poster = await uploadGuideVideoObject(await fs.promises.readFile(result.posterPath), 'jpg', 'image/jpeg');
      stored.push(poster.key);
    }

    const saved = await setVideo(videoId, {
      status: 'ready',
      error: undefined,
      url: video.url,
      key: video.key,
      posterUrl: poster?.url,
      posterKey: poster?.key,
      durationSec: result.info.durationSec,
      width: result.info.width,
      height: result.info.height,
      bytes: result.bytes,
    });
    // The video was deleted while it was being compressed: nothing points at these objects.
    if (saved.matchedCount === 0) await Promise.all(stored.map(deleteGuideVideoObject));
  } catch (error: any) {
    console.error('[video guide] processing failed:', error?.message || error);
    await Promise.all(stored.map(deleteGuideVideoObject));
    await setVideo(videoId, { status: 'failed', error: FAILED_MESSAGE }).catch(() => undefined);
  } finally {
    await Promise.all([uploadPath, ...made].map(remove));
  }
};

/** One encode at a time: ffmpeg already uses every core, and two at once only make both slower. */
let queue: Promise<void> = Promise.resolve();

/** Queues an uploaded file for compression. Returns at once; the video turns `ready` or `failed` later. */
export const enqueueVideoProcessing = (videoId: string, uploadPath: string): void => {
  queue = queue.then(() => processUpload(videoId, uploadPath)).catch(() => undefined);
};

/**
 * The queue lives in memory, so a restart loses any video still being compressed (and its temporary
 * file). Called once at startup: those videos are marked failed, which tells the Super Admin to
 * upload again instead of leaving a spinner that never ends.
 */
export const failInterruptedVideos = async (): Promise<void> => {
  try {
    const result = await GuideVideoGroup.updateMany(
      { 'videos.status': 'processing' },
      { $set: { 'videos.$[stuck].status': 'failed', 'videos.$[stuck].error': 'Processing was interrupted. Please upload this video again.' } },
      { arrayFilters: [{ 'stuck.status': 'processing' }] }
    );
    if (result.modifiedCount > 0) console.warn('[video guide] marked interrupted uploads as failed');
    await fs.promises.rm(VIDEO_TMP_DIR, { recursive: true, force: true });
  } catch (error: any) {
    console.error('[video guide] startup clean-up failed:', error?.message || error);
  }
};
