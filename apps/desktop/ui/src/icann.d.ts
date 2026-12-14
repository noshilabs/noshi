// packages/protocol/src/icann.js, through vite.config.ts's alias: plain JavaScript, typed here.
declare module '@icann' {
  /** Whether ICANN has delegated `tld` (lowercase), as of the list ni-protocol pins. */
  export function isIcannTld(tld: string): boolean;
}
