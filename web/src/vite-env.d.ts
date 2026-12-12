/// <reference types="vite/client" />
/** Which build of the app this is (the git commit, or a time stamp for a local build). */
declare const __BUILD_ID__: string
/** Where this build serves the OCR engine files from (same site), e.g. /ocr/5.1.1-5.1.1-1.0.0. Not set outside a Vite build. */
declare const __OCR_DIR__: string | undefined
