// ni-desktop-ui — one icon for each action and section, the same wherever it appears: the toolbar, the menus, buttons,
// dialog title bars, Activity, agent requests, the status bar, notices and empty states. A plan's kind always shows
// its action's icon (KIND_ACTION). Platinum and Classic use the same icons; Graphite has its own drawings of them
// (line.ts).
//
// The icons are files, svg/<name>-16.svg and svg/<name>-32.svg: each drawn twice, on a 16 and a 32 grid, so their 1 px
// outlines stay crisp. Up to 20 px the 16 drawing is used, above it the 32 one. They are plain SVG (presentation
// attributes, no style or script), so the playground and the explorer can take them as they are.

import type { PlanKind } from '../../backend/types';
import { isGraphite, useLook } from '../../app/theme';
import { cn } from '../cn';
import { lineSvg } from './line';

const FILES = import.meta.glob<string>('./svg/*.svg', { query: '?raw', import: 'default', eager: true });

/** Every action and section, and what it is called. */
export const ACTIONS = {
  browser: 'Browser',
  back: 'Back',
  forward: 'Forward',
  reload: 'Reload',
  stop: 'Stop',
  home: 'Home',
  guide: 'Guide',
  info: 'Page Info',
  source: 'View Source',
  remix: 'Remix',
  guestbook: 'Sign a guestbook',
  hide: 'Hide guestbook entries',
  bookmark: 'Bookmark',
  follow: 'Follow a site',
  network: 'Litecoin, live',
  names: 'Names',
  claim: 'Claim a name',
  point: 'Point a name',
  transfer: 'Transfer a name',
  sites: 'Sites',
  'new-site': 'New site',
  template: 'Template to start a site from',
  folder: 'Folder of files on this computer',
  edit: 'Edit',
  publish: 'Publish',
  history: 'History',
  restore: 'Restore a version',
  webring: 'Webring',
  inscribe: 'Inscribe',
  wallet: 'Wallet',
  send: 'Send',
  receive: 'Receive and add coins',
  recover: 'Recover coins',
  freeze: 'Freeze coins (set them aside)',
  key: 'Recovery words',
  agents: 'Agents',
  approve: 'Approve',
  decline: 'Decline',
  revoke: 'Revoke an agent',
  activity: 'Activity',
  find: 'Find',
  share: 'Share a site',
  surf: 'Surf to a random site',
  new: 'New',
  undo: 'Undo',
  redo: 'Redo',
  cut: 'Cut',
  copy: 'Copy',
  paste: 'Paste',
  delete: 'Delete',
  bold: 'Bold',
  italic: 'Italic',
  underline: 'Underline',
  color: 'Text color',
  link: 'Link',
  list: 'List',
  center: 'Center',
  image: 'Insert an image',
  rule: 'Horizontal line',
  open: 'Open elsewhere (the old web, an explorer)',
  settings: 'Preferences',
  lock: 'Lock',
  unlock: 'Unlock',
  help: 'Help',
  keyboard: 'Keyboard shortcuts',
} as const;

export type ActionName = keyof typeof ACTIONS;

/** The action of each kind of plan. */
export const KIND_ACTION: Record<PlanKind, ActionName> = {
  'name.claim': 'claim',
  'name.set': 'point',
  'name.transfer': 'transfer',
  'site.publish': 'publish',
  'site.restore': 'restore',
  'ring.create': 'webring',
  'ring.update': 'webring',
  inscribe: 'inscribe',
  send: 'send',
  transfer: 'transfer',
  recover: 'recover',
  'guestbook.sign': 'guestbook',
  'guestbook.rules': 'hide',
  'rune.mint': 'inscribe',
  'rune.send': 'send',
  'rune.etch': 'inscribe',
  'market.buy': 'receive',
  'market.list': 'send',
  'market.stop': 'recover',
  split: 'freeze',
  'message.sign': 'key',
};

export type IconSize = 16 | 20 | 24 | 32 | 40 | 48;

/** The file's SVG: the 16 drawing up to 20 px, the 32 one above. */
export const actionSvg = (name: ActionName, size: IconSize): string => FILES[`./svg/${name}-${size <= 20 ? 16 : 32}.svg`] ?? '';

export function ActionIcon({ name, size = 16, className }: { name: ActionName; size?: IconSize; className?: string }) {
  const line = isGraphite(useLook().look);
  // The markup is the app's own files, read at build time, or its own drawings (line.ts)
  return <span className={cn('ai', `ai--${size}`, line && 'ai--line', className)} aria-hidden="true" dangerouslySetInnerHTML={{ __html: line ? lineSvg(name) : actionSvg(name, size) }} />;
}

/** The icon of a plan's kind. */
export const KindIcon = ({ kind, size = 16, className }: { kind: PlanKind; size?: IconSize; className?: string }) => (
  <ActionIcon name={KIND_ACTION[kind]} size={size} className={className} />
);
