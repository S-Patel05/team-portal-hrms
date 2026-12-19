/**
 * Build-time facts (wxt.config.ts `define`), with fallbacks so unit tests run without a build.
 */
declare const __KW_PRODUCTION_PORTAL__: string | undefined;
declare const __KW_DEV_BUILD__: boolean | undefined;
declare const __KW_APP_NAME__: string | undefined;

export const PRODUCTION_PORTAL: string = typeof __KW_PRODUCTION_PORTAL__ === "string" ? __KW_PRODUCTION_PORTAL__ : "https://portal.example.com";

/** Product name (build-time WXT_APP_NAME / APP_NAME; "Team Portal" by default). */
export const APP_NAME: string = typeof __KW_APP_NAME__ === "string" && __KW_APP_NAME__ ? __KW_APP_NAME__ : "Team Portal";

/** Development builds may also connect to a portal on http://localhost:<port>. */
export const IS_DEV_BUILD: boolean = typeof __KW_DEV_BUILD__ === "boolean" ? __KW_DEV_BUILD__ : true;

export const DEFAULT_LOCAL_PORT = 3943;
