import { describe, expect, test } from 'bun:test';
import {
	bytesToBase64,
	describeExportOutcome,
	exportFile,
	type ExportFilePorts,
	type ExportFileRequest
} from './export-file';

const request: ExportFileRequest = {
	bytes: new Uint8Array([0, 1, 254, 255]),
	filename: 'kirifina-backup-2026-12-10.zip',
	mime: 'application/zip'
};

interface FakeOptions {
	nativePlatform?: boolean;
	downloadError?: Error;
	writeResults?: Partial<Record<'Documents' | 'External' | 'Cache', string | Error>>;
	shareError?: Error;
}

function fakePorts(options: FakeOptions = {}) {
	const downloads: ExportFileRequest[] = [];
	const writes: Array<{ path: string; data: string; directory: string }> = [];
	const shares: Array<{ files: string[]; title: string; dialogTitle: string }> = [];
	const ports: ExportFilePorts = {
		isNativePlatform: () => options.nativePlatform ?? false,
		downloadFile: (file) => {
			if (options.downloadError) throw options.downloadError;
			downloads.push(file);
		},
		native: () => ({
			writeFile: async (args) => {
				writes.push(args);
				const result =
					options.writeResults?.[args.directory] ??
					(args.directory === 'Documents'
						? 'file:///sdcard/Documents/' + args.path
						: args.directory === 'External'
							? 'file:///sdcard/Android/data/app/files/' + args.path
							: 'file:///data/user/0/app/cache/' + args.path);
				if (result instanceof Error) throw result;
				return { uri: result };
			},
			share: async (args) => {
				shares.push(args);
				if (options.shareError) throw options.shareError;
			}
		})
	};
	return { ports, downloads, writes, shares };
}

describe('exportFile platform decision', () => {
	test('web downloads a blob and never touches native ports', async () => {
		const fake = fakePorts();
		const result = await exportFile(request, fake.ports);
		expect(result).toEqual({
			outcome: 'downloaded',
			filename: 'kirifina-backup-2026-12-10.zip',
			byteSize: 4
		});
		expect(fake.downloads).toEqual([request]);
		expect(fake.writes).toEqual([]);
		expect(fake.shares).toEqual([]);
		expect(describeExportOutcome(result)).toBe('Downloaded kirifina-backup-2026-12-10.zip');
	});

	test('native saves to Documents and shares the file URI', async () => {
		const fake = fakePorts({ nativePlatform: true });
		const result = await exportFile(request, fake.ports);
		expect(result).toEqual({
			outcome: 'saved',
			filename: 'kirifina-backup-2026-12-10.zip',
			byteSize: 4,
			directory: 'Documents',
			uri: 'file:///sdcard/Documents/kirifina-backup-2026-12-10.zip',
			shared: true,
			sharedFrom: 'Documents'
		});
		expect(fake.writes).toEqual([
			{
				path: 'kirifina-backup-2026-12-10.zip',
				data: 'AAH+/w==',
				directory: 'Documents'
			}
		]);
		expect(fake.shares).toEqual([
			{
				files: ['file:///sdcard/Documents/kirifina-backup-2026-12-10.zip'],
				title: 'kirifina-backup-2026-12-10.zip',
				dialogTitle: 'Share Kirifina export'
			}
		]);
		expect(describeExportOutcome(result)).toBe(
			'Saved to Documents and the share sheet opened (kirifina-backup-2026-12-10.zip)'
		);
	});

	test('native falls back to app external files when the Documents write fails', async () => {
		const fake = fakePorts({
			nativePlatform: true,
			writeResults: { Documents: new Error('public documents unavailable') }
		});
		const result = await exportFile(request, fake.ports);
		expect(result.outcome).toBe('saved');
		if (result.outcome === 'saved') {
			expect(result.directory).toBe('External');
			expect(result.shared).toBe(true);
			expect(result.sharedFrom).toBe('External');
		}
		expect(fake.writes.map((write) => write.directory)).toEqual(['Documents', 'External']);
		expect(fake.shares).toHaveLength(1);
		expect(describeExportOutcome(result)).toBe(
			'Saved to app external files and the share sheet opened (kirifina-backup-2026-12-10.zip)'
		);
	});

	test('native falls back to temporary Cache only when Documents and External fail', async () => {
		const fake = fakePorts({
			nativePlatform: true,
			writeResults: {
				Documents: new Error('public documents unavailable'),
				External: new Error('external files unavailable')
			}
		});
		const result = await exportFile(request, fake.ports);
		expect(result.outcome).toBe('saved');
		if (result.outcome === 'saved') {
			expect(result.directory).toBe('Cache');
			expect(result.shared).toBe(true);
			expect(result.sharedFrom).toBe('Cache');
		}
		expect(fake.writes.map((write) => write.directory)).toEqual(['Documents', 'External', 'Cache']);
		expect(describeExportOutcome(result)).toContain('Saved temporarily to Cache');
		expect(describeExportOutcome(result)).toContain('can delete cache files at any time');
	});

	test('native shares a cache copy when Documents returns a content URI', async () => {
		const fake = fakePorts({
			nativePlatform: true,
			writeResults: { Documents: 'content://media/external/file/42' }
		});
		const result = await exportFile(request, fake.ports);
		expect(result.outcome).toBe('saved');
		if (result.outcome === 'saved') {
			expect(result.directory).toBe('Documents');
			expect(result.uri).toBe('content://media/external/file/42');
			expect(result.shared).toBe(true);
			expect(result.sharedFrom).toBe('Cache');
		}
		expect(fake.writes.map((write) => write.directory)).toEqual(['Documents', 'Cache']);
		expect(fake.shares).toEqual([
			{
				files: ['file:///data/user/0/app/cache/kirifina-backup-2026-12-10.zip'],
				title: 'kirifina-backup-2026-12-10.zip',
				dialogTitle: 'Share Kirifina export'
			}
		]);
		expect(describeExportOutcome(result)).toBe(
			'Saved to Documents and the share sheet opened with a copy from temporary Cache (kirifina-backup-2026-12-10.zip)'
		);
	});

	test('a plain absolute path from the native writer is shared as a file URI', async () => {
		const fake = fakePorts({
			nativePlatform: true,
			writeResults: { Documents: '/sdcard/Documents/kirifina-backup-2026-12-10.zip' }
		});
		const result = await exportFile(request, fake.ports);
		expect(fake.shares[0]?.files).toEqual([
			'file:///sdcard/Documents/kirifina-backup-2026-12-10.zip'
		]);
		expect(result.outcome).toBe('saved');
	});
});

describe('exportFile failure handling', () => {
	test('when every native write fails it throws and never shares or claims success', async () => {
		const fake = fakePorts({
			nativePlatform: true,
			writeResults: {
				Documents: new Error('documents denied'),
				External: new Error('external denied'),
				Cache: new Error('cache denied')
			}
		});
		await expect(exportFile(request, fake.ports)).rejects.toThrow(
			'could not be saved on this device'
		);
		await expect(exportFile(request, fake.ports)).rejects.toThrow('documents denied');
		expect(fake.shares).toEqual([]);
		expect(fake.downloads).toEqual([]);
	});

	test('a cancelled share sheet still reports the save, without a second sheet', async () => {
		const fake = fakePorts({
			nativePlatform: true,
			shareError: new Error('Share canceled')
		});
		const result = await exportFile(request, fake.ports);
		expect(result.outcome).toBe('saved');
		if (result.outcome === 'saved') {
			expect(result.directory).toBe('Documents');
			expect(result.shared).toBe(false);
			expect(result.sharedFrom).toBeNull();
		}
		expect(fake.shares).toHaveLength(1);
		expect(fake.writes).toHaveLength(1);
		expect(describeExportOutcome(result)).toBe(
			'Saved to Documents (kirifina-backup-2026-12-10.zip), but the share sheet could not be completed'
		);
	});

	test('a failing web download propagates instead of reporting a download', async () => {
		const fake = fakePorts({ downloadError: new Error('download blocked') });
		await expect(exportFile(request, fake.ports)).rejects.toThrow('download blocked');
	});
});

describe('bytesToBase64', () => {
	test('encodes binary bytes exactly, across chunk boundaries', () => {
		expect(bytesToBase64(new Uint8Array([0, 1, 254, 255]))).toBe('AAH+/w==');
		const large = new Uint8Array(40000);
		for (let i = 0; i < large.length; i += 1) large[i] = i % 251;
		const decoded = atob(bytesToBase64(large));
		expect(decoded.length).toBe(large.length);
		for (let i = 0; i < large.length; i += 1) {
			expect(decoded.charCodeAt(i)).toBe(large[i]);
		}
	});
});
