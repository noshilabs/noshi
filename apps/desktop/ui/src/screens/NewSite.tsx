// ni-desktop-ui — a new site, GeoCities style, in three boxes: what it's called, where it lives (Pick a
// neighborhood: the site lists that webring and Newcomers, and the ring keeper reviews it after its first
// publish), and what it starts from (a template, shown as a live picture of it, a folder on this computer, watched on
// the desktop, or a blank page). Nothing is on-chain until the first publish. From a claim settling, ?for=<name> says
// which name the homepage is for.

import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useMemo, useRef, useState } from 'react';
import { BackendError, type UploadFile, type Webring } from '../backend/types';
import { formatBytes, plural } from '../lib/format';
import { normalizePath } from '../lib/paths';
import { base64 } from '../lib/preview';
import { useBackend } from '../app/backend';
import { qk, useTemplateFiles, useTemplates, useWallet, useWebrings } from '../app/data';
import { usePlatform } from '../app/platform';
import { navigate, useRoute } from '../app/router';
import { Page } from '../app/shell';
import { cn } from '../ui/cn';
import { ActionIcon } from '../ui/icons/actions';
import { Button, Callout, CheckRow, Field, OptionList, Panel, SkeletonLines, TextInput } from '../ui/primitives';
import { SiteFrame } from '../ui/preview';
import { useToast } from '../ui/toast';
import { NoWallet } from './NoWallet';

type Source = 'template' | 'folder' | 'blank';

/** What each neighborhood is about, GeoCities style. */
const HOODS: Record<string, string> = {
  'Area 51': 'Space, UFOs and science fiction',
  Arcade: 'Games, high scores and chiptunes',
  Athens: 'Teaching, poems and books',
  Heartland: 'Home, food, pets and the lake',
  Newcomers: 'Everyone new, while they settle in',
  Hollywood: 'Films and actors',
  SoHo: 'Art and writing',
  Tokyo: 'Anime and the Far East',
  Paris: 'Romance, poetry and the arts',
  Lounge: 'Hanging out and small talk',
  Augusta: 'Golf',
  Baja: 'Off-road and adventure travel',
  'Bourbon Street': 'Jazz, Cajun food and the South',
  Broadway: 'Theater and musicals',
  'Cape Canaveral': 'Science, math and aviation',
  'Capitol Hill': 'Government and politics',
  'College Park': 'University life',
  Colosseum: 'Sports and athletics',
  'Enchanted Forest': 'For and by kids',
  Eureka: 'Small business',
  'Fashion Avenue': 'Fashion and beauty',
  'Hot Springs': 'Health and fitness',
  'Madison Avenue': 'Advertising',
  'Motor City': 'Cars and racing',
  'Napa Valley': 'Food and wine',
  Nashville: 'Country music',
  Pentagon: 'Military life',
  Petsburgh: 'Pets',
  'Picket Fence': 'Home improvement',
  Pipeline: 'Extreme sports',
  'Rain Forest': 'Conservation and the environment',
  'Research Triangle': 'Research and technology',
  'Rodeo Drive': 'Shopping',
  'Silicon Valley': 'Computers and programming',
  'South Beach': 'Chatting and friends',
  'Sunset Strip': 'Rock, punk and grunge',
  'Television City': 'Television',
  'The Tropics': 'Vacations and resorts',
  'Times Square': 'Computer and video games',
  Vienna: 'Classical music, opera and ballet',
  'Wall Street': 'Business and finance',
  Wellesley: 'Women',
  'West Hollywood': 'Gay, lesbian, bisexual and transgender',
  Yosemite: 'Hiking, climbing and the outdoors',
  // the launch webrings (packages/launch-kit/rings/titles.json), as they are spelled on mainnet; the ones above that
  // share a title (Arcade, Athens, Heartland, Newcomers, SoHo, Tokyo, Colosseum) keep the demo's words
  Area51: 'Science fiction, fantasy, space and the unexplained',
  SiliconValley: 'Computers, programming and hardware projects',
  SunsetStrip: 'Music you make, collect or love',
  Cinema: 'Film and television',
  'Fan Club': 'Fan pages and shrines',
  'Great Outdoors': 'Hiking, camping, fishing and trip reports',
  RainForest: 'Nature, gardens, birds and the environment',
  CapeCanaveral: 'Science, mathematics, astronomy and flight',
  CollegePark: 'Class notes, school projects and clubs',
  MotorCity: 'Cars, motorcycles and race days',
  WestHollywood: 'LGBTQ+ home pages',
  Kitchen: 'Recipes and family cookbooks',
  Menagerie: 'Pets and the people who love them',
  'Main Street': 'About me, my links, my guestbook',
  'Under Construction': 'Tables, GIFs, MIDI and hit counters',
  "What's Cool": "A curator's picks (closed)",
  'Corner Shop': "Small businesses' and makers' own pages",
  Demoscene: 'Demos, shaders, intros and benchmarks',
  Occult: 'Magic, tarot, folklore and the strange',
  Litecoin: 'The chain itself, from its own sources',
  Chainworks: 'How block chains work, explained by hand',
  Museum: 'Old plates, scans, films and histories',
  'Plain Text': 'Pages in characters only',
  'Open Source': 'Software, language models and tools you can study and modify',
};

/** A new site's title until its owner names it: its name ("maya.ltc"), not a title made up for them. */
const homepageTitle = (name: string): string => name;

export function NewSite() {
  const wallet = useWallet().data;
  if (wallet === null) return <NoWallet title="New Site" what="A homepage of your own, from a template, a folder or a blank page." />;
  return <NewSiteForm />;
}

function NewSiteForm() {
  const templates = useTemplates();
  const webrings = useWebrings();
  const rings = webrings.data;
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const route = useRoute();
  const forName = route.query.get('for');
  const [title, setTitle] = useState(forName ? homepageTitle(forName) : '');
  const platform = usePlatform();
  const [source, setSource] = useState<Source>(platform.webLive ? 'blank' : 'template');
  const [template, setTemplate] = useState('home');
  const [hood, setHood] = useState<string>('');
  const [newcomers, setNewcomers] = useState(true);
  /** The web reads the files; the desktop keeps the folder's path, opens it where it is and watches it. */
  const [folder, setFolder] = useState<{ name: string; path?: string; files: UploadFile[]; bytes?: number; skipped: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const list = (templates.data ?? []).filter((t) => t.id !== 'blank');
  const hoods = useMemo(() => (rings ?? []).filter((r) => r.neighborhood && r.title !== 'Newcomers'), [rings]);
  const newcomersRing = rings?.find((r) => r.title === 'Newcomers' && r.neighborhood) ?? null;
  const picked: Webring | null = hoods.find((r) => r.id === hood) ?? null;

  const readFolder = async (files: FileList) => {
    const out: UploadFile[] = [];
    let skipped = 0;
    const all = [...files];
    const top = all[0]?.webkitRelativePath.split('/')[0] ?? 'folder';
    for (const f of all) {
      const path = (f.webkitRelativePath || f.name).split('/').slice(1).join('/') || f.name;
      if (path.split('/').some((s) => s.startsWith('.') || s === 'node_modules') || normalizePath(path) !== path || f.size === 0) {
        skipped++;
        continue;
      }
      out.push({ path, base64: base64(new Uint8Array(await f.arrayBuffer())) });
    }
    setFolder({ name: top, files: out, skipped });
    if (!title) setTitle(top);
  };

  const pick = async () => {
    if (!platform.pickFolder) return picker.current?.click();
    try {
      const f = await platform.pickFolder();
      if (!f) return;
      setError(null);
      setFolder({
        name: f.name, path: f.path, skipped: f.skipped,
        files: f.files.map((x) => ({ path: x.path, base64: '' })), bytes: f.files.reduce((n, x) => n + x.bytes, 0),
      });
      if (!title) setTitle(f.name);
    } catch (e) {
      setError(BackendError.from(e).message);
    }
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const from =
        source === 'template' ? { kind: 'template' as const, template } :
          source === 'folder' ? (folder?.path ? { kind: 'folder' as const, path: folder.path } : { kind: 'folder' as const, path: folder?.name ?? '', files: folder?.files ?? [] }) :
            { kind: 'blank' as const };
      const ringIds = [...(picked ? [picked.id] : []), ...(newcomers && newcomersRing ? [newcomersRing.id] : [])];
      const site = await backend.createSite({ title: title.trim() || 'Untitled site', from, ...(ringIds.length ? { rings: ringIds } : {}) });
      void qc.invalidateQueries({ queryKey: qk.sites });
      toast({ title: `${site.title} is ready to edit`, body: 'Nothing is on-chain until you publish.', tone: 'ok', icon: 'new-site' });
      navigate(`/sites/${encodeURIComponent(site.id)}`, { tab: 'editor' });
    } catch (e) {
      setError(BackendError.from(e).message);
    } finally {
      setBusy(false);
    }
  };

  const folderBytes = folder?.bytes ?? folder?.files.reduce((n, f) => n + Math.floor((f.base64.length * 3) / 4), 0) ?? 0;
  const ready = source !== 'folder' || (folder?.files.length ?? 0) > 0;

  return (
    <Page
      title="New Site"
      crumbs={[{ label: 'Sites', to: '/sites' }]}
      description={forName
        ? `A homepage for ${forName}: when the name is yours, publishing points it here. Nothing is on-chain until you publish.`
        : 'Three questions, GeoCities style. You can change everything before you publish, and nothing is on-chain until you do.'}
    >
      <form
        className="new-site"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void create();
        }}
      >
        <Panel title="1. What's it called?" icon={<ActionIcon name="new-site" />}>
          <Field label="Title" hint="The site's name for you and in its page title. It isn't inscribed until you publish, and a name like maya.ltc can point at it.">
            <TextInput value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Maya's Corner" autoFocus />
          </Field>
        </Panel>

        <Panel title="2. Pick a neighborhood" icon={<ActionIcon name="webring" />}>
          <div className="form-stack">
            <p className="hint">
              A neighborhood is a webring: Prev, Next and Random go around its sites, and visitors find you that way. Your site
              lists it from its first version, and membership begins once the keeper lists your site back.
            </p>
            {!rings ? (webrings.isError ? <p className="hint">The neighborhoods show here once this mirror lists webrings.</p> : <SkeletonLines lines={4} />) : (
              <OptionList<string>
                label="Neighborhood"
                value={hood}
                onChange={setHood}
                className="hood-pick"
                options={[
                  ...hoods.map((r) => ({
                    value: r.id, icon: <ActionIcon name="webring" size={24} />, title: r.title,
                    note: `${HOODS[r.title] ?? 'A webring'} · ${plural(r.members.length, 'site')}`,
                  })),
                  { value: '', icon: <ActionIcon name="sites" size={24} />, title: 'None for now', note: 'Join one later, from its page in the browser.' },
                ]}
              />
            )}
            {newcomersRing && (
              <CheckRow
                checked={newcomers}
                onCheckedChange={setNewcomers}
                label="And Newcomers"
                hint={`Every new site's first ring: ${plural(newcomersRing.members.length, 'site')} settling in.`}
              />
            )}
          </div>
        </Panel>

        <Panel title="3. Start from" icon={<ActionIcon name="template" />}>
          {platform.webLive && <p className="hint">Edit here, then download the folder to publish with the desktop app or CLI. Use a separate folder for each site you want listed.</p>}
          <div className="form-stack">
            <fieldset className="choice">
              <legend className="sr-only">Start from</legend>
              <div className="starts">
                {templates.isPending ? <SkeletonLines lines={3} /> : list.map((t) => (
                  <StartCard
                    key={t.id}
                    on={source === 'template' && template === t.id}
                    onClick={() => {
                      setSource('template');
                      setTemplate(t.id);
                    }}
                    title={`A template: ${t.title}`}
                    body={`${t.about} ${plural(t.files, 'file')}, ${formatBytes(t.bytes)}.`}
                    picture={<TemplatePicture id={t.id} title={t.title} />}
                  />
                ))}
                <StartCard on={source === 'blank'} onClick={() => setSource('blank')} title="A blank page" body="One index.html to write yourself." picture={<TemplatePicture id="blank" title="A blank page" />} />
                <StartCard on={source === 'folder'} onClick={() => setSource('folder')} title="A folder" body="Your own files. The desktop app watches the folder for changes." picture={<span className="start-card__icon"><ActionIcon name="folder" size={48} /></span>} />
              </div>
            </fieldset>

            {source === 'folder' && (
              <div className="folder-pick">
                <input
                  ref={picker}
                  type="file"
                  className="sr-only"
                  aria-label="Folder"
                  multiple
                  // @ts-expect-error: a non-standard attribute every browser supports
                  webkitdirectory=""
                  onChange={(e) => e.target.files && void readFolder(e.target.files)}
                />
                <Button action="folder" onClick={() => void pick()}>{folder ? 'Choose another folder…' : 'Choose a folder…'}</Button>
                {folder && (
                  <p className="hint">
                    <span className="mono">{folder.path ?? `${folder.name}/`}</span>: {plural(folder.files.length, 'file')}, {formatBytes(folderBytes)}
                    {folder.skipped ? ` · ${plural(folder.skipped, 'file')} skipped (hidden, empty or a name that can't be a path)` : ''}
                  </p>
                )}
                {folder && !folder.files.some((f) => f.path === 'index.html') && (
                  <Callout tone="warn">There is no index.html at the top of this folder: add one before you publish.</Callout>
                )}
              </div>
            )}
          </div>
        </Panel>

        {error && <Callout tone="danger" title="The site wasn't created">{error}</Callout>}

        <div className="inline-actions new-site__go">
          <Button type="submit" variant="primary" action="new-site" loading={busy} disabled={!ready}>Create Site</Button>
          <Button onClick={() => navigate('/sites')}>Cancel</Button>
          {picked && <span className="hint">It lists {picked.title}{newcomers && newcomersRing ? ' and Newcomers' : ''}.</span>}
        </div>
      </form>
    </Page>
  );
}

/** A way to start: its picture, then a button over the whole card (a frame can't sit inside a button). */
function StartCard({ title, body, on, onClick, picture }: { title: string; body: string; on: boolean; onClick: () => void; picture: ReactNode }) {
  return (
    <div className={cn('start-card', on && 'is-on')}>
      <span className="start-card__picture" aria-hidden="true">{picture}</span>
      <button type="button" className="start-card__button" aria-pressed={on} onClick={onClick}>
        <span className="start-card__title">{title}</span>
        <span className="start-card__body">{body}</span>
      </button>
    </div>
  );
}

/** A live picture of a template: its index.html in the sandboxed frame, small and out of the tab order. */
function TemplatePicture({ id, title }: { id: string; title: string }) {
  const files = useTemplateFiles(id);
  return (
    <span className="start-card__shot" inert>
      {files ? (
        <SiteFrame files={files} page="index.html" label={`${title}, a small picture`} className="start-card__frame" decorative />
      ) : (
        <span className="start-card__icon"><ActionIcon name={id === 'blank' ? 'new' : 'template'} size={48} /></span>
      )}
    </span>
  );
}
