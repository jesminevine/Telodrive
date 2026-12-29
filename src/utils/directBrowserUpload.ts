// Loads the prebuilt GramJS browser uploader (public/gramjs-uploader.js, built
// by `npm run build:gramjs` via scripts/build-gramjs-uploader.mjs) and calls it.
// Why prebuilt with esbuild instead of normal Vite bundling: GramJS is CommonJS
// with circular dependencies; Vite/Rollup's ESM conversion breaks them
// ("Class extends value undefined is not a constructor or null"), while
// esbuild preserves Node-like lazy module evaluation and works correctly.
//
// (The uploader core lives in ./gramjsUploaderCore.ts and is bundled by esbuild.)

export type DirectBrowserUploadOptions = {
  apiId: number;
  apiHash: string;
  sessionString: string;
  channelId: string;
  channelAccessHash?: string;
  fileName: string;
  chunkIndex: number;
  totalChunks: number;
  blob: Blob;
  onProgress?: (bytesDone: number) => void;
  signal?: AbortSignal;
};

export type DirectBrowserUploadResult = {
  ok: true;
  telegramMessageId: number;
  size: number;
  sha256: string;
};

type UploaderApi = {
  directBrowserUploadChunk?: (
    opts: DirectBrowserUploadOptions
  ) => Promise<DirectBrowserUploadResult>;
};

let scriptPromise: Promise<UploaderApi> | null = null;

function getGlobalUploader(): UploaderApi | undefined {
  const w = window as unknown as { TeloGramUploader?: UploaderApi };
  return w.TeloGramUploader;
}

function loadUploaderScript(): Promise<UploaderApi> {
  const existing = getGlobalUploader();
  if (existing?.directBrowserUploadChunk) {
    return Promise.resolve(existing);
  }
  if (!scriptPromise) {
    scriptPromise = new Promise<UploaderApi>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/gramjs-uploader.js';
      script.async = true;
      script.onload = () => {
        const api = getGlobalUploader();
        if (api?.directBrowserUploadChunk) {
          resolve(api);
        } else {
          scriptPromise = null;
          reject(new Error('GramJS uploader script loaded but API is missing'));
        }
      };
      script.onerror = () => {
        scriptPromise = null;
        reject(new Error('Could not load /gramjs-uploader.js'));
      };
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

export async function directBrowserUploadChunk(
  opts: DirectBrowserUploadOptions
): Promise<DirectBrowserUploadResult> {
  const api = await loadUploaderScript();
  return api.directBrowserUploadChunk!(opts);
}
