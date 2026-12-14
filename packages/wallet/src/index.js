// ni-wallet — non-custodial Litecoin taproot wallet and ord-compatible inscriber.

export { NETWORKS, COIN_TYPE, network, isAddress } from './networks.js';
export { generateMnemonic, walletFromMnemonic, walletFromXpub } from './keys.js';
export {
  INSCRIPTIONS, GAP, watchedChange, walletAddresses, usedChange, seenChange, changeIndex,
} from './addresses.js';
export * as cbor from './cbor.js';
export { encodeProperties, decodeProperties } from './properties.js';
export { isInscriptionId, isTxid, parseInscriptionId, idToBytes, idFromBytes } from './ids.js';
export { toTags, revealScript, parseRevealTx, propertiesBytes } from './envelope.js';
export {
  DEFAULT_POSTAGE, MIN_FEE_RATE, MAX_FEE_RATE, DUST, TAPROOT_DUST, DUST_RELAY_FEE, dustLimit, InsufficientFundsError,
  planInscribe, signPlan,
} from './inscribe.js';
export { planSend, signSend, planTransfer, planRecovery, signRecovery } from './send.js';
export { makeOrd } from './ord.js';
export { makeRpc, RpcError } from './rpc.js';
export { makeEsplora } from './esplora.js';
export {
  utxos, aboutMetadata, createSite, publishVersion, registerName, setName, createRing, updateRing, signGuestbook, gallery, broadcast,
  broadcastRegistration, revealWhenReady, commitStatus,
} from './ni.js';
