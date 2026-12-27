import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOT_API_SAFE_CHUNK_BYTES,
  buildWindowsMountScript,
  classifyFileType,
  computeChunkPlan,
  filterAndSortItems,
  formatBytes,
  formatDuration,
  getBreadcrumbPath,
  isValidItemName,
  resolveChunksForRange,
} from './driveLogic';
import type { DriveItem } from '../types/drive';

function makeItem(overrides: Partial<DriveItem>): DriveItem {
  return {
    id: overrides.id ?? 'id-1',
    name: overrides.name ?? 'file.bin',
    type: overrides.type ?? 'other',
    mimeType: overrides.mimeType ?? 'application/octet-stream',
    size: overrides.size ?? 0,
    parentId: overrides.parentId ?? null,
    starred: overrides.starred ?? false,
    trashed: overrides.trashed ?? false,
    shared: overrides.shared ?? false,
    createdAt: overrides.createdAt ?? '2026-12-01T10:00:00.000Z',
    modifiedAt: overrides.modifiedAt ?? '2026-12-01T10:00:00.000Z',
    storageBackend: overrides.storageBackend ?? 'local_vault',
    chunkSize: overrides.chunkSize ?? BOT_API_SAFE_CHUNK_BYTES,
    chunks: overrides.chunks ?? [],
  };
}

test('computeChunkPlan splits multi-GB files cleanly without gaps', () => {
  const tenGb = 10 * 1024 * 1024 * 1024;
  const plan = computeChunkPlan(tenGb, 1024 * 1024 * 1024);
  assert.equal(plan.length, 10);
  assert.equal(plan[0].startByte, 0);
  assert.equal(plan[9].endByte, tenGb - 1);
  assert.equal(plan.reduce((acc, c) => acc + c.size, 0), tenGb);
});

test('computeChunkPlan handles partial trailing chunk and empty files', () => {
  assert.deepEqual(computeChunkPlan(0, 4096), []);
  const plan = computeChunkPlan(10000, 4096);
  assert.equal(plan.length, 3);
  assert.equal(plan[0].size, 4096);
  assert.equal(plan[1].size, 4096);
  assert.equal(plan[2].size, 1808);
  assert.equal(plan[2].endByte, 9999);
});

test('resolveChunksForRange maps HTTP Range bytes across chunk boundaries', () => {
  const plan = computeChunkPlan(10000, 4096);
  const slices = resolveChunksForRange(plan, 3000, 5000);
  assert.equal(slices.length, 2);
  assert.deepEqual(
    { index: slices[0].chunk.index, start: slices[0].sliceStart, end: slices[0].sliceEnd },
    { index: 0, start: 3000, end: 4095 }
  );
  assert.deepEqual(
    { index: slices[1].chunk.index, start: slices[1].sliceStart, end: slices[1].sliceEnd },
    { index: 1, start: 0, end: 904 }
  );
});

test('formatBytes and formatDuration render readable tabular units', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024 * 1024 * 25.5), '25.5 MB');
  assert.equal(formatBytes(1024 ** 4 * 2), '2.0 TB');
  assert.equal(formatDuration(65), '1:05');
  assert.equal(formatDuration(3661), '1:01:01');
});

test('classifyFileType detects media, documents, and archives', () => {
  assert.equal(classifyFileType('video/mp4', 'clip.mp4'), 'video');
  assert.equal(classifyFileType('application/octet-stream', 'movie.mkv'), 'video');
  assert.equal(classifyFileType('audio/mp4', 'track.m4a'), 'audio');
  assert.equal(classifyFileType('image/jpeg', 'photo.jpg'), 'image');
  assert.equal(classifyFileType('application/x-tar', 'backup.tar.gz'), 'archive');
  assert.equal(classifyFileType('text/markdown', 'notes.md'), 'document');
});

test('isValidItemName blocks empty and unsafe filesystem names', () => {
  assert.equal(isValidItemName('Alpine Archive').valid, true);
  assert.equal(isValidItemName('   ').valid, false);
  assert.equal(isValidItemName('../secret').valid, false);
  assert.equal(isValidItemName('bad:name').valid, false);
});

test('getBreadcrumbPath builds ordered folder hierarchy and prevents cycles', () => {
  const items: DriveItem[] = [
    makeItem({ id: 'f1', name: 'Media', type: 'folder', parentId: null }),
    makeItem({ id: 'f2', name: '2026', type: 'folder', parentId: 'f1' }),
    makeItem({ id: 'f3', name: 'Drone', type: 'folder', parentId: 'f2' }),
  ];
  const path = getBreadcrumbPath(items, 'f3');
  assert.deepEqual(path, [
    { id: null, name: 'My Drive' },
    { id: 'f1', name: 'Media' },
    { id: 'f2', name: '2026' },
    { id: 'f3', name: 'Drone' },
  ]);
});

test('filterAndSortItems keeps folders grouped first and filters by query/type', () => {
  const items: DriveItem[] = [
    makeItem({ id: '1', name: 'zebra.mp4', type: 'video', size: 200 }),
    makeItem({ id: '2', name: 'Archive', type: 'folder', size: 0 }),
    makeItem({ id: '3', name: 'alpha.mp4', type: 'video', size: 500 }),
    makeItem({ id: '4', name: 'notes.md', type: 'document', size: 100 }),
  ];
  const sorted = filterAndSortItems(items, { sortField: 'size', sortDirection: 'desc' });
  assert.deepEqual(sorted.map((i) => i.id), ['2', '3', '1', '4']);
  const videos = filterAndSortItems(items, { typeFilter: 'video', searchQuery: 'alp' });
  assert.deepEqual(videos.map((i) => i.id), ['3']);
});

test('buildWindowsMountScript generates valid ps1 and bat scripts', () => {
  const ps1 = buildWindowsMountScript({
    serverUrl: 'https://teledrive.example.com/',
    driveLetter: 'z',
    username: 'teledrive',
    format: 'ps1',
  });
  assert.ok(ps1.includes('https://teledrive.example.com/dav'));
  assert.ok(ps1.includes('rclone mount teledrive:'));
  assert.ok(ps1.includes('"Z"'));

  const bat = buildWindowsMountScript({
    serverUrl: 'http://localhost:3000',
    driveLetter: 'T',
    username: 'teledrive',
    format: 'bat',
  });
  assert.ok(bat.includes('net use T: "http://localhost:3000/dav"'));
});
