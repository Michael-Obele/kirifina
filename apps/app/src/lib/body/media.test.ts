import { describe, expect, test } from 'bun:test';
import {
	MAX_JOURNAL_VIDEO_BYTES,
	MAX_JOURNAL_VIDEO_DURATION_SEC,
	MAX_PHOTO_FILE_BYTES,
	MAX_PHOTO_SOURCE_DIMENSION,
	imageDimensionsError,
	journalVideoDurationError,
	journalVideoFileError,
	parseImageHeaderDimensions,
	photoFileError,
	probeVideoFile,
	processProgressPhoto,
	type VideoMetadata
} from './media.ts';

function pngBytes(width: number, height: number): Uint8Array {
	const bytes = new Uint8Array(24);
	bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
	bytes.set([0x00, 0x00, 0x00, 0x0d], 8);
	bytes.set([0x49, 0x48, 0x44, 0x52], 12); // IHDR
	bytes[16] = (width >>> 24) & 0xff;
	bytes[17] = (width >>> 16) & 0xff;
	bytes[18] = (width >>> 8) & 0xff;
	bytes[19] = width & 0xff;
	bytes[20] = (height >>> 24) & 0xff;
	bytes[21] = (height >>> 16) & 0xff;
	bytes[22] = (height >>> 8) & 0xff;
	bytes[23] = height & 0xff;
	return bytes;
}

function jpegBytes(width: number, height: number): Uint8Array {
	// SOI, APP0 segment, then SOF0 with precision/height/width.
	const bytes = new Uint8Array([
		0xff, 0xd8,
		0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
		0xff, 0xc0, 0x00, 0x11, 0x08,
		(height >> 8) & 0xff, height & 0xff,
		(width >> 8) & 0xff, width & 0xff,
		0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01
	]);
	return bytes;
}

function heicBytes(width: number, height: number): Uint8Array {
	// ftyp box (heic brand), then an ispe box: size, 'ispe', version/flags, w, h.
	const bytes = new Uint8Array(48);
	bytes.set([0x00, 0x00, 0x00, 0x18], 0);
	bytes.set([0x66, 0x74, 0x79, 0x70], 4); // ftyp
	bytes.set([0x68, 0x65, 0x69, 0x63], 8); // heic
	bytes.set([0x00, 0x00, 0x00, 0x14], 20);
	bytes.set([0x69, 0x73, 0x70, 0x65], 24); // ispe
	bytes[32] = (width >>> 24) & 0xff;
	bytes[33] = (width >>> 16) & 0xff;
	bytes[34] = (width >>> 8) & 0xff;
	bytes[35] = width & 0xff;
	bytes[36] = (height >>> 24) & 0xff;
	bytes[37] = (height >>> 16) & 0xff;
	bytes[38] = (height >>> 8) & 0xff;
	bytes[39] = height & 0xff;
	return bytes;
}

function gifBytes(width: number, height: number): Uint8Array {
	const bytes = new Uint8Array(10);
	bytes.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0); // GIF89a
	bytes[6] = width & 0xff;
	bytes[7] = (width >> 8) & 0xff;
	bytes[8] = height & 0xff;
	bytes[9] = (height >> 8) & 0xff;
	return bytes;
}

describe('parseImageHeaderDimensions', () => {
	test('reads PNG, JPEG and GIF headers without decoding', () => {
		expect(parseImageHeaderDimensions(pngBytes(4032, 3024))).toEqual({ width: 4032, height: 3024 });
		expect(parseImageHeaderDimensions(jpegBytes(1920, 1080))).toEqual({ width: 1920, height: 1080 });
		expect(parseImageHeaderDimensions(gifBytes(320, 240))).toEqual({ width: 320, height: 240 });
		expect(parseImageHeaderDimensions(heicBytes(4032, 3024))).toEqual({ width: 4032, height: 3024 });
	});

	test('returns null for unknown or truncated headers', () => {
		expect(parseImageHeaderDimensions(new Uint8Array([1, 2, 3]))).toBeNull();
		expect(parseImageHeaderDimensions(pngBytes(10, 10).slice(0, 10))).toBeNull();
		expect(parseImageHeaderDimensions(new Uint8Array(0))).toBeNull();
	});
});

describe('photo guards', () => {
	test('photoFileError rejects non-images and oversize files before decode', () => {
		expect(photoFileError({ type: 'image/jpeg', size: 1024 })).toBeNull();
		expect(photoFileError({ type: 'video/mp4', size: 1024 })).toContain('image');
		expect(photoFileError({ type: 'image/jpeg', size: MAX_PHOTO_FILE_BYTES + 1 })).toContain('limit');
	});

	test('imageDimensionsError rejects oversize sides and pixel counts', () => {
		expect(imageDimensionsError(1280, 960)).toBeNull();
		expect(imageDimensionsError(MAX_PHOTO_SOURCE_DIMENSION + 1, 100)).toContain('limit');
		expect(imageDimensionsError(8000, 8000)).toContain('pixels');
	});

	test('processProgressPhoto rejects an oversize file before any decode attempt', async () => {
		const fakeFile = { type: 'image/jpeg', size: MAX_PHOTO_FILE_BYTES + 1 } as unknown as File;
		await expect(processProgressPhoto(fakeFile)).rejects.toThrow('limit');
	});

	test('processProgressPhoto rejects oversize header dimensions before decode', async () => {
		const blob = new Blob([pngBytes(MAX_PHOTO_SOURCE_DIMENSION + 1, 100)], { type: 'image/png' });
		const file = new File([blob], 'huge.png', { type: 'image/png' });
		await expect(processProgressPhoto(file)).rejects.toThrow('limit');
	});
});

/**
 * Test double for HTMLVideoElement: reports metadata only while a source is
 * attached. removeAttribute('src') + load() resets it, exactly like a
 * browser, so a probe that reads the element after teardown sees NaN/0.
 */
class FakeVideo {
	preload = '';
	muted = false;
	onloadedmetadata: (() => void) | null = null;
	onerror: (() => void) | null = null;
	duration = Number.NaN;
	videoWidth = 0;
	videoHeight = 0;
	srcValue = '';
	init: { duration: number; width: number; height: number; fail: boolean };

	constructor(init: { duration?: number; width?: number; height?: number; fail?: boolean } = {}) {
		this.init = {
			duration: init.duration ?? 2,
			width: init.width ?? 320,
			height: init.height ?? 240,
			fail: init.fail ?? false
		};
	}

	get src(): string {
		return this.srcValue;
	}

	set src(value: string) {
		this.srcValue = value;
		queueMicrotask(() => {
			if (this.init.fail) {
				this.onerror?.();
				return;
			}
			this.duration = this.init.duration;
			this.videoWidth = this.init.width;
			this.videoHeight = this.init.height;
			this.onloadedmetadata?.();
		});
	}

	removeAttribute(name: string): void {
		if (name === 'src') this.srcValue = '';
		this.duration = Number.NaN;
		this.videoWidth = 0;
		this.videoHeight = 0;
	}

	load(): void {
		this.duration = Number.NaN;
		this.videoWidth = 0;
		this.videoHeight = 0;
	}
}

describe('probeVideoFile', () => {
	// Real container signatures; decoding is the browser's job (see the
	// browser check in the B2 report), while this test pins the ordering
	// bug: metadata must be copied out before the element is unloaded.
	const webm = new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])], { type: 'video/webm' });
	const mp4 = new Blob([new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70])], {
		type: 'video/mp4'
	});

	test('reads duration and dimensions before tearing the element down', async () => {
		for (const file of [webm, mp4]) {
			const video = new FakeVideo({ duration: 2, width: 320, height: 240 });
			const meta = await probeVideoFile(file, {
				createVideo: () => video as unknown as HTMLVideoElement
			});
			expect(meta).toEqual<VideoMetadata>({ durationSec: 2, width: 320, height: 240 });
			// Teardown ran after the read: the element is unloaded.
			expect(video.duration).toBeNaN();
			expect(video.src).toBe('');
		}
	});

	test('reports unreadable dimensions as null', async () => {
		const video = new FakeVideo({ duration: 5, width: 0, height: 0 });
		const meta = await probeVideoFile(webm, {
			createVideo: () => video as unknown as HTMLVideoElement
		});
		expect(meta).toEqual<VideoMetadata>({ durationSec: 5, width: null, height: null });
	});

	test('rejects when the element reports an error', async () => {
		const video = new FakeVideo({ fail: true });
		await expect(
			probeVideoFile(webm, { createVideo: () => video as unknown as HTMLVideoElement })
		).rejects.toThrow('could not be read');
	});
});

describe('journal video guards', () => {
	test('journalVideoFileError rejects non-videos and oversize files', () => {
		expect(journalVideoFileError({ type: 'video/mp4', size: 1024 })).toBeNull();
		expect(journalVideoFileError({ type: 'image/png', size: 1024 })).toContain('video');
		expect(journalVideoFileError({ type: 'video/mp4', size: MAX_JOURNAL_VIDEO_BYTES + 1 })).toContain('limit');
	});

	test('journalVideoDurationError rejects overlong and unreadable durations', () => {
		expect(journalVideoDurationError(30)).toBeNull();
		expect(journalVideoDurationError(MAX_JOURNAL_VIDEO_DURATION_SEC + 1)).toContain('limit');
		expect(journalVideoDurationError(Number.NaN)).toContain('could not be read');
		expect(journalVideoDurationError(Number.POSITIVE_INFINITY)).toContain('could not be read');
	});
});
