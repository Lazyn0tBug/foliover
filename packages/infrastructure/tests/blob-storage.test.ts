import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import { createLocalBlobStorage, mimeTypeOfExt } from '../src/blob-storage.ts';

describe('content-addressed BlobStorage', () => {
  let prevRoot: string | undefined;
  let tmpRoot: string;

  beforeEach(() => {
    prevRoot = process.env.STORAGE_ROOT;
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-blob-test-'));
    process.env.STORAGE_ROOT = tmpRoot;
  });

  afterEach(() => {
    if (prevRoot === undefined) delete process.env.STORAGE_ROOT;
    else process.env.STORAGE_ROOT = prevRoot;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  test('deduplicates identical content by SHA-256, reads back, and removes cleanly', () => {
    const blobs = createLocalBlobStorage();
    const content = Buffer.from('%PDF-1.7 sample content');

    const a = blobs.put({
      originalName: 'report-v1.pdf',
      content,
      allowedExts: ['.pdf'],
      maxSizeMb: 5,
      folder: 'materials',
    });
    const b = blobs.put({
      originalName: 'report-v2.pdf',
      content,
      allowedExts: ['.pdf'],
      maxSizeMb: 5,
      folder: 'materials',
    });

    expect(a.sha256).toBe(b.sha256);
    expect(a.storageUri).toBe(b.storageUri);
    expect(a.mimeType).toBe('application/pdf');
    expect(blobs.exists(a.storageUri)).toBe(true);
    expect(Buffer.from(blobs.get(a.storageUri)).toString()).toBe('%PDF-1.7 sample content');

    expect(blobs.remove(a.storageUri)).toBe(true);
    expect(blobs.exists(a.storageUri)).toBe(false);
    expect(blobs.remove(a.storageUri)).toBe(false);
  });

  test('gcOrphans removes unreferenced blobs while keeping referenced ones', () => {
    const blobs = createLocalBlobStorage();
    const keep = blobs.put({
      originalName: 'keep.txt',
      content: Buffer.from('keep me'),
      allowedExts: ['.txt'],
      maxSizeMb: 1,
      folder: 'materials',
    });
    const orphan = blobs.put({
      originalName: 'orphan.txt',
      content: Buffer.from('delete me'),
      allowedExts: ['.txt'],
      maxSizeMb: 1,
      folder: 'materials',
    });

    const removed = blobs.gcOrphans('materials', new Set([keep.storageUri]));
    expect(removed).toBe(1);
    expect(blobs.exists(keep.storageUri)).toBe(true);
    expect(blobs.exists(orphan.storageUri)).toBe(false);
    expect(mimeTypeOfExt('.unknown')).toBe('application/octet-stream');
  });
});
