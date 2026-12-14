// ni-desktop-ui — a Backend over a command transport: Tauri's `invoke` and `listen` in the desktop app, or an HTTP
// equivalent on the web. Each method is one command named in snake_case (`planNameClaim` → `plan_name_claim`),
// called with `{ req }` when it takes a request; events arrive on one channel, `ni://event`, as BackendEvent
// payloads. The desktop shell passes its own functions, so this file needs no Tauri package:
//
//   import { invoke } from '@tauri-apps/api/core';
//   import { listen } from '@tauri-apps/api/event';
//   const backend = createInvokeBackend({ invoke, listen: (ch, cb) => listen(ch, (e) => cb(e.payload)) });

import { type Backend, type BackendEvent, BackendError } from './types';

export type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
/** Calls `handler` for each payload on `channel`; resolves to the unlisten function. */
export type Listen = (channel: string, handler: (payload: unknown) => void) => Promise<() => void>;

export const EVENT_CHANNEL = 'ni://event';

type Method = Exclude<keyof Backend, 'subscribe'>;

/** Every method of Backend but subscribe. The type below fails to compile if one is missing. */
export const METHODS = [
  'status', 'search', 'network',
  'wallet', 'newPhrase', 'createWallet', 'importWallet', 'unlock', 'lock', 'revealPhrase', 'markBackedUp',
  'setPassphrase', 'accounts', 'addAccount', 'switchAccount', 'renameAccount', 'receiveAddress', 'coins', 'updateCoin', 'inscriptions', 'tokens', 'runeInfo', 'ltc20Token',
  'ltc20Wallet', 'faucet',
  'appAllow', 'appConnect', 'appCoins', 'appReady', 'appSeller', 'appLook', 'appCancel', 'appSign', 'appRelease', 'appWithdraw',
  'appInscribeTransfer', 'planMarketHome',
  'names', 'lookupName', 'nameHistory',
  'sites', 'site', 'siteFiles', 'readFile', 'writeFile', 'renameFile', 'deleteFile', 'discardChanges', 'versions',
  'templates', 'templateFiles', 'createSite', 'rings',
  'planNameClaim', 'planNamesClaim', 'planNameSet', 'planNameTransfer', 'planPublish', 'planRestore',
  'planRingCreate', 'planRingUpdate', 'planInscribe', 'planSend', 'planInscriptionSend', 'planSplit', 'planSignMessage', 'planRecover', 'planSign', 'planGuestbookRules',
  'planRuneMint', 'planRuneSend', 'planRuneSendBatch', 'planRuneEtch', 'planLtc20', 'planLtc20Send', 'planLtc20TransferBatch', 'confirm', 'discardPlan',
  'operations', 'operation', 'resumeOperation',
  'agents', 'allowances', 'setAllowance', 'requests', 'approveRequest', 'declineRequest', 'redoRequest', 'audit',
  'revokeAgent', 'agentSetup',
  'resolve', 'fetch', 'stop', 'feed', 'files', 'networkNames', 'networkTokens', 'fileTypes', 'fileInfo', 'fileAfter', 'oldWebAsks', 'webrings', 'random', 'searchNetwork', 'guestbook', 'shareLink', 'bookmarks',
  'addBookmark', 'updateBookmark', 'removeBookmark', 'contacts', 'addContact', 'updateContact', 'removeContact', 'history', 'recordVisit', 'clearHistory', 'setPlanTip',
  'settings', 'updateSettings', 'checkEndpoint',
] as const satisfies readonly Method[];

type Missing = Exclude<Method, (typeof METHODS)[number]>;
const allListed: [Missing] extends [never] ? true : Missing = true;
void allListed;

/** "planNameClaim" → "plan_name_claim" */
export const commandName = (method: string): string => method.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

export function createInvokeBackend({ invoke, listen }: { invoke: Invoke; listen: Listen }): Backend {
  const call = (method: Method) => async (req?: unknown) => {
    try {
      return await invoke(commandName(method), req === undefined ? {} : { req });
    } catch (err) {
      throw BackendError.from(err);
    }
  };
  const backend = Object.fromEntries(METHODS.map((m) => [m, call(m)])) as unknown as Omit<Backend, 'subscribe'>;
  return {
    ...backend,
    subscribe(listener: (event: BackendEvent) => void) {
      let unlisten: (() => void) | null = null;
      let closed = false;
      void listen(EVENT_CHANNEL, (payload) => listener(payload as BackendEvent)).then((fn) => {
        if (closed) fn();
        else unlisten = fn;
      });
      return () => {
        closed = true;
        unlisten?.();
      };
    },
  };
}
