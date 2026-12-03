import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import guideRoutes from '../routes/guideRoutes';
import { superAdminOnly, requireAdmin } from '../middleware/authMiddleware';
import { looksLikeVideo } from '../utils/fileGuard';
import { deleteGuideVideoObject, setStorageClientForTests } from '../services/uploadService';
import { compressArgs, compressVideo, ffmpegBinary, parseVideoInfo } from '../services/videoGuideService';

/**
 * The user-guide editor and the video guide. No database and no object storage: the router is read
 * as data, the storage client is a fake, and the one real thing that runs is ffmpeg, on a two-second
 * clip it generates itself.
 */

describe('guide routes: who may change the guide', () => {
  const endpoints: Array<{ method: string; path: string; handles: unknown[] }> = [];
  for (const layer of (guideRoutes as any).stack) {
    if (!layer.route) continue;
    for (const method of Object.keys(layer.route.methods)) {
      endpoints.push({ method, path: layer.route.path, handles: layer.route.stack.map((item: any) => item.handle) });
    }
  }

  test('the whole router sits behind the admin role guard', () => {
    const routerLevel = (guideRoutes as any).stack.filter((layer: any) => !layer.route).map((layer: any) => layer.handle);
    assert.ok(routerLevel.includes(requireAdmin), 'survey and institute users must not reach the guide API');
  });

  test('every endpoint that changes something is Super Admin only', () => {
    const writes = endpoints.filter((endpoint) => endpoint.method !== 'get');
    assert.equal(writes.length, 9, 'a write endpoint was added or removed: check its guard and update this count');
    for (const endpoint of writes) {
      assert.equal(endpoint.handles[0], superAdminOnly, `${endpoint.method.toUpperCase()} ${endpoint.path} must start with superAdminOnly`);
    }
  });

  test('reading the guide and the video list is open to the Mahallu admin', () => {
    const reads = endpoints.filter((endpoint) => endpoint.method === 'get');
    assert.deepEqual(reads.map((endpoint) => endpoint.path).sort(), ['/chapters', '/videos']);
    for (const endpoint of reads) assert.ok(!endpoint.handles.includes(superAdminOnly));
  });
});

describe('video uploads are judged by their bytes', () => {
  const withHead = (head: number[] | string, at = 0) => {
    const buffer = Buffer.alloc(32);
    Buffer.from(head as any, typeof head === 'string' ? 'latin1' : undefined).copy(buffer, at);
    return buffer;
  };

  test('MP4 / MOV (ftyp box) and WebM / MKV (EBML) are videos', () => {
    assert.equal(looksLikeVideo(withHead('ftypisom', 4)), true);
    assert.equal(looksLikeVideo(withHead('ftypqt  ', 4)), true);
    assert.equal(looksLikeVideo(withHead([0x1a, 0x45, 0xdf, 0xa3])), true);
  });

  test('an image, a page of HTML and an empty file are not', () => {
    assert.equal(looksLikeVideo(withHead([0x89, 0x50, 0x4e, 0x47])), false);
    assert.equal(looksLikeVideo(Buffer.from('<html><script>alert(1)</script></html>')), false);
    assert.equal(looksLikeVideo(Buffer.alloc(0)), false);
  });
});

describe('ffmpeg output is read correctly', () => {
  test('duration, picture size and codecs', () => {
    const info = parseVideoInfo(
      [
        "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'a.mp4':",
        '  Duration: 00:01:56.61, start: 0.000000, bitrate: 646 kb/s',
        '  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 1920x1080 [SAR 1:1 DAR 16:9], 558 kb/s, 30 fps',
        '  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 79 kb/s (default)',
      ].join('\n')
    );
    assert.deepEqual(info, { durationSec: 117, width: 1920, height: 1080, videoCodec: 'h264', audioCodec: 'aac' });
  });

  test('a file that is not a video yields no video codec', () => {
    assert.equal(parseVideoInfo('a.txt: Invalid data found when processing input').videoCodec, undefined);
  });
});

describe('compression settings', () => {
  const args = compressArgs('in.upload', 'out.mp4');
  const valueOf = (flag: string) => args[args.indexOf(flag) + 1];

  test('constant quality H.264 with the index moved to the front', () => {
    assert.equal(valueOf('-c:v'), 'libx264');
    assert.equal(valueOf('-crf'), '24');
    assert.equal(valueOf('-pix_fmt'), 'yuv420p');
    assert.equal(valueOf('-movflags'), '+faststart');
  });

  test('memory is budgeted: single-threaded decode, capped encoder threads, short lookahead', () => {
    assert.ok(args.indexOf('-threads') < args.indexOf('-i'), 'the decoder thread count is an input option');
    assert.equal(args[args.indexOf('-threads') + 1], '1');
    assert.equal(args[args.lastIndexOf('-threads') + 1], '2', 'encoder threads default to 2');
    assert.equal(valueOf('-filter_threads'), '1');
    assert.match(valueOf('-x264-params'), /rc-lookahead=20/);
  });

  test('GUIDE_VIDEO_THREADS sets the encoder threads, within 1-8', () => {
    const saved = process.env.GUIDE_VIDEO_THREADS;
    try {
      process.env.GUIDE_VIDEO_THREADS = '4';
      const four = compressArgs('a', 'b');
      assert.equal(four[four.lastIndexOf('-threads') + 1], '4');
      for (const bad of ['0', '64', 'lots', '']) {
        process.env.GUIDE_VIDEO_THREADS = bad;
        const fallback = compressArgs('a', 'b');
        assert.equal(fallback[fallback.lastIndexOf('-threads') + 1], '2', `"${bad}" falls back to 2`);
      }
    } finally {
      if (saved === undefined) delete process.env.GUIDE_VIDEO_THREADS;
      else process.env.GUIDE_VIDEO_THREADS = saved;
    }
  });

  test('resolution is capped, never raised, and audio is optional', () => {
    assert.match(valueOf('-vf'), /min\(1920,iw\)/);
    assert.ok(args.includes('0:a:0?'), 'a recording without sound must still encode');
  });
});

describe('video guide storage', () => {
  const sent: any[] = [];
  const savedFolder = process.env.DO_SPACES_FOLDER;
  before(() => {
    process.env.DO_SPACES_FOLDER = 'uploads';
    setStorageClientForTests({ send: async (command: any) => void sent.push(command.input) });
  });
  after(() => {
    setStorageClientForTests(null);
    if (savedFolder === undefined) delete process.env.DO_SPACES_FOLDER;
    else process.env.DO_SPACES_FOLDER = savedFolder;
  });

  test('only objects in the video guide folder can be deleted', async () => {
    const original = console.error;
    console.error = () => undefined;
    try {
      for (const key of [
        'uploads/banners/1-abc.jpg',
        'uploads/documents/x/1-abc.pdf',
        'uploads/guide-videos/../banners/1-abc.jpg',
        'uploads/guide-videos/nested/1-abc.mp4',
        'uploads/guide-videos/1-abc.exe',
        '',
        undefined,
      ]) {
        assert.equal(await deleteGuideVideoObject(key), false, `must refuse ${String(key)}`);
      }
    } finally {
      console.error = original;
    }
    assert.equal(sent.length, 0, 'a refused key must never reach the storage client');

    assert.equal(await deleteGuideVideoObject('uploads/guide-videos/1700000000000-abc123def.mp4'), true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].Key, 'uploads/guide-videos/1700000000000-abc123def.mp4');
  });
});

describe('compressing a real clip', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guide-video-test-'));
  const input = path.join(dir, 'clip.upload');
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('produces a smaller, streamable MP4 with a poster', async () => {
    // An odd-width clip at a wasteful bitrate, with the index at the end, like an editor export.
    const made = spawnSync(ffmpegBinary(), [
      '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=642x360:rate=30',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '4M', '-pix_fmt', 'yuv444p', '-f', 'mp4', input,
    ]);
    assert.equal(made.status, 0, String(made.stderr));

    const result = await compressVideo(input);
    const output = fs.readFileSync(result.videoPath);

    assert.ok(result.bytes < fs.statSync(input).size, 'the stored file must not be larger than the upload');
    assert.equal(result.info.videoCodec, 'h264');
    assert.equal(result.info.durationSec, 2);
    assert.equal(result.info.height, 360);
    assert.equal(result.info.width! % 2, 0, 'H.264 4:2:0 needs an even width');
    // Faststart: the index (moov) comes before the picture data (mdat), so playback starts at once.
    assert.ok(output.indexOf('moov') > 0 && output.indexOf('moov') < output.indexOf('mdat'), 'moov must precede mdat');
    assert.ok(result.posterPath && fs.statSync(result.posterPath).size > 0, 'a poster frame is written');
  });

  test('a file that is not a video is rejected', async () => {
    const junk = path.join(dir, 'junk.upload');
    fs.writeFileSync(junk, 'this is not a video');
    await assert.rejects(compressVideo(junk), /not a readable video/);
  });
});
