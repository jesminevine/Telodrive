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

export type BrowserAuthPlatform = 'web' | 'android' | 'windows';

type UploaderApi = {
  directBrowserUploadChunk?: (
    opts: DirectBrowserUploadOptions
  ) => Promise<DirectBrowserUploadResult>;
  startBrowserQrLogin?: (opts: {
    apiId: number;
    apiHash: string;
    platform?: BrowserAuthPlatform;
  }) => Promise<{ flowId: string; loginUrl: string; expiresAt: number }>;
  pollBrowserQrLogin?: (
    flowId: string
  ) => Promise<
    | { status: 'waiting'; loginUrl?: string; expiresAt: number }
    | { status: 'needs_2fa'; flowId: string }
    | { status: 'authorized'; sessionString: string }
  >;
  startBrowserPhoneLogin?: (opts: {
    apiId: number;
    apiHash: string;
    phoneNumber: string;
    platform?: BrowserAuthPlatform;
  }) => Promise<{ flowId: string; phoneNumber: string; expiresAt: number }>;
  verifyBrowserPhoneCode?: (opts: {
    flowId: string;
    code: string;
  }) => Promise<
    | { status: 'authorized'; sessionString: string }
    | { status: 'needs_2fa'; flowId: string }
  >;
  verifyBrowser2FA?: (opts: {
    flowId: string;
    password: string;
    onStatus?: (step: string) => void;
  }) => Promise<{ status: 'authorized'; sessionString: string }>;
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
      script.src = '/gramjs-uploader.js?v=1.0.3-2fa2';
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

export async function startBrowserQrLogin(opts: {
  apiId: number;
  apiHash: string;
  platform?: BrowserAuthPlatform;
}) {
  const api = await loadUploaderScript();
  if (!api.startBrowserQrLogin) {
    throw new Error('Browser QR login is unavailable in loaded uploader bundle.');
  }
  return api.startBrowserQrLogin(opts);
}

export async function pollBrowserQrLogin(flowId: string) {
  const api = await loadUploaderScript();
  if (!api.pollBrowserQrLogin) {
    throw new Error('Browser QR login poll is unavailable in loaded uploader bundle.');
  }
  return api.pollBrowserQrLogin(flowId);
}

export async function startBrowserPhoneLogin(opts: {
  apiId: number;
  apiHash: string;
  phoneNumber: string;
  platform?: BrowserAuthPlatform;
}) {
  const api = await loadUploaderScript();
  if (!api.startBrowserPhoneLogin) {
    throw new Error('Browser phone login is unavailable in loaded uploader bundle.');
  }
  return api.startBrowserPhoneLogin(opts);
}

export async function verifyBrowserPhoneCode(opts: { flowId: string; code: string }) {
  const api = await loadUploaderScript();
  if (!api.verifyBrowserPhoneCode) {
    throw new Error('Browser phone verify is unavailable in loaded uploader bundle.');
  }
  return api.verifyBrowserPhoneCode(opts);
}

export async function verifyBrowser2FA(opts: {
  flowId: string;
  password: string;
  onStatus?: (step: string) => void;
}) {
  const api = await loadUploaderScript();
  if (!api.verifyBrowser2FA) {
    throw new Error('Browser 2FA verify is unavailable in loaded uploader bundle.');
  }
  return api.verifyBrowser2FA(opts);
}
