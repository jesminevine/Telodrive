// Entry point for the esbuild-prebuilt GramJS browser uploader bundle
// (scripts/build-gramjs-uploader.mjs -> public/gramjs-uploader.js).
// The bundle exposes `window.TeloGramUploader.directBrowserUploadChunk`.
import { directBrowserUploadChunk } from './gramjsUploaderCore';

export { directBrowserUploadChunk };
