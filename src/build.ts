/** Which cc-webgl build is running. Consumers link this checkout with `file:` and import `dist/`, so a
 *  checkout that was pulled but not rebuilt keeps serving older code; compare `commit` with the checkout. */
export interface BuildInfo {
  /** Commit the build came from; `'source'` when running from `src/` (tests), `'unknown'` without git. */
  readonly commit: string;
  /** True when tracked files differed from that commit at build time. */
  readonly dirty: boolean;
}

// Replaced by vite.config.ts at build time.
declare const __CC_WEBGL_BUILD__: BuildInfo | undefined;

export const BUILD: BuildInfo =
  typeof __CC_WEBGL_BUILD__ === 'undefined' ? { commit: 'source', dirty: false } : __CC_WEBGL_BUILD__;
