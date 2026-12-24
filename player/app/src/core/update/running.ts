// The version the running player goes by, for updates and when it pairs (ADR 0014, amendment of 2026-12-24, #1309). Pure.
// A package reports the version it was made for (packaging/version.ts writes it). A package made
// without one, and every unpackaged run, is a development build. That word is no SemVer version, so it
// compares with nothing and no update is ever offered for it (status.ts).

export const DEVELOPMENT = "development";

/** What the update check compares with, Settings shows and pairing sends (the backend takes 1 to 40 characters): the package's own version, or `DEVELOPMENT`. */
export const runningVersion = (packaged: boolean, version: string): string => (packaged ? version : DEVELOPMENT);
