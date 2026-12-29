// Entry point for the esbuild-prebuilt GramJS browser uploader bundle
// (scripts/build-gramjs-uploader.mjs -> public/gramjs-uploader.js).
// The bundle exposes `window.TeloGramUploader.directBrowserUploadChunk`.
import {
  directBrowserUploadChunk,
  startBrowserQrLogin,
  pollBrowserQrLogin,
  startBrowserPhoneLogin,
  verifyBrowserPhoneCode,
  verifyBrowser2FA,
  isBrowserAuthFlow,
} from './gramjsUploaderCore';

export {
  directBrowserUploadChunk,
  startBrowserQrLogin,
  pollBrowserQrLogin,
  startBrowserPhoneLogin,
  verifyBrowserPhoneCode,
  verifyBrowser2FA,
  isBrowserAuthFlow,
};
