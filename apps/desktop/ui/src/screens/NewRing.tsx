// ni-desktop-ui — a new webring, in one dialog: its title and which of your sites it lists first. Create… opens the
// review like every spend. Anyone can make one; you keep it: other sites ask to join by listing it, and you add them
// from the ring's page. A site of yours is in once its next version lists the ring back (Publish ticks it).
//
// And what a ring's keeper does to it from its page, each a dialog that ends in the same review: Rename… and Add a
// Site… (one that hasn't asked: it is in once its own next version lists the ring back). Both write the ring's next
// version, its whole title and list, as the protocol has it.

import { useState } from 'react';
import { plural } from '../lib/format';
import { ringMember, ringMemberProblem, ringTitleProblem, sameTitle } from '../lib/rings';
import type { Webring } from '../backend/types';
import { useBackend } from '../app/backend';
import { browseTo } from '../app/browse';
import { useRings, useSites, useWallet, useWebrings } from '../app/data';
import { useReview } from '../app/review';
import { Dialog } from '../ui/dialog';
import { ActionIcon } from '../ui/icons/actions';
import { Button, Callout, CheckRow, Field, TextInput } from '../ui/primitives';

export function NewRingDialog({ onClose }: { onClose: () => void }) {
  const backend = useBackend();
  const review = useReview();
  const wallet = useWallet().data;
  const rings = useWebrings().data ?? [];
  // only a published site with a name can be listed by that name
  const sites = (useSites().data ?? []).filter((s) => s.root && s.name);
  const [title, setTitle] = useState('');
  const [members, setMembers] = useState<string[]>([]);
  const problem = title ? ringTitleProblem(title) : null;
  const twin = title.trim() ? sameTitle(rings, title) : null;
  const ready = !!wallet && !ringTitleProblem(title);

  const create = () => {
    if (!ready) return;
    const req = { title: title.trim(), members };
    onClose();
    review({
      make: (feeRate) => backend.planRingCreate({ ...req, ...(feeRate ? { feeRate } : {}) }),
      onConfirmed: () => browseTo('about:rings'),
    });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="New Webring"
      titleIcon="webring"
      icon={<ActionIcon name="webring" size={32} />}
      description={
        <>
          <h3>Start a webring?</h3>
          <p>A webring is a circle of sites that link to each other. You keep it: sites ask to join, and you add them.</p>
        </>
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" action="webring" onClick={create} disabled={!ready}>Create…</Button>
        </>
      }
    >
      <div className="sign-dialog">
        {wallet === null && (
          <Callout tone="info" title="A webring needs a wallet">
            A webring is written on Litecoin, so it takes a few coins. Get your own name first: the app sets up a wallet with it.
          </Callout>
        )}
        <form
          className="sign-dialog__form"
          onSubmit={(e) => {
            e.preventDefault();
            create();
          }}
        >
          <Field
            label="Title"
            error={problem}
            hint={twin ? `There is already a webring called ${twin.title}, with ${plural(twin.members.length, 'site')}. Yours would be a second one: people find the older one first.` : 'What the ring is about: "Retro Web", "Cat People", "Model Trains".'}
          >
            <TextInput value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Retro Web" data-autofocus="" />
          </Field>
          {sites.length > 0 && (
            <fieldset className="publish-dialog__rings">
              <legend>Start it with:</legend>
              {sites.map((s) => (
                <CheckRow
                  key={s.id}
                  checked={members.includes(s.name!)}
                  onCheckedChange={(v) => setMembers(v ? [...members, s.name!] : members.filter((m) => m !== s.name))}
                  label={s.name}
                  hint={`${s.title}. It's in once its next version lists the ring: Publish offers it.`}
                />
              ))}
            </fieldset>
          )}
        </form>
      </div>
    </Dialog>
  );
}

/** What a ring you keep lists now, whether or not each site lists it back: a ring's next version is its whole list. */
function useListed(ring: Webring): string[] {
  return useRings().data?.find((r) => r.id === ring.id)?.members ?? ring.members.map((m) => m.name);
}

/** A ring you keep, by its id, once the list of webrings has it. */
function useKept(id: string): Webring | null {
  return useWebrings().data?.find((r) => r.id === id && r.mine) ?? null;
}

export function RenameRingDialog({ ring, onClose }: { ring: string; onClose: () => void }) {
  const kept = useKept(ring);
  return kept && <RenameRing ring={kept} onClose={onClose} />;
}

export function AddToRingDialog({ ring, onClose }: { ring: string; onClose: () => void }) {
  const kept = useKept(ring);
  return kept && <AddToRing ring={kept} onClose={onClose} />;
}

function RenameRing({ ring, onClose }: { ring: Webring; onClose: () => void }) {
  const backend = useBackend();
  const review = useReview();
  const rings = useWebrings().data ?? [];
  const listed = useListed(ring);
  const [title, setTitle] = useState(ring.title);
  const same = title.trim() === ring.title;
  const problem = ringTitleProblem(title);
  const twin = same ? null : sameTitle(rings.filter((r) => r.id !== ring.id), title);

  const rename = () => {
    if (problem || same) return;
    const req = { ring: ring.id, title: title.trim(), members: listed };
    onClose();
    review({ make: (feeRate) => backend.planRingUpdate({ ...req, ...(feeRate ? { feeRate } : {}) }) });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Rename Webring"
      titleIcon="webring"
      icon={<ActionIcon name="webring" size={32} />}
      description={
        <>
          <h3>Rename {ring.title}?</h3>
          <p>The ring stays the same ring, with the same sites: only its title changes, for everyone.</p>
        </>
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" action="webring" onClick={rename} disabled={!!problem || same}>Rename…</Button>
        </>
      }
    >
      <form
        className="sign-dialog__form"
        onSubmit={(e) => {
          e.preventDefault();
          rename();
        }}
      >
        <Field
          label="Title"
          error={problem}
          hint={twin ? `There is already a webring called ${twin.title}, with ${plural(twin.members.length, 'site')}.` : undefined}
        >
          <TextInput value={title} onChange={(e) => setTitle(e.target.value)} data-autofocus="" />
        </Field>
      </form>
    </Dialog>
  );
}

function AddToRing({ ring, onClose }: { ring: Webring; onClose: () => void }) {
  const backend = useBackend();
  const review = useReview();
  const listed = useListed(ring);
  const [site, setSite] = useState('');
  const problem = site ? ringMemberProblem(site, listed) : null;
  const member = ringMember(site);

  const add = () => {
    if (!member || ringMemberProblem(site, listed)) return;
    const req = { ring: ring.id, title: ring.title, members: [...listed, member] };
    onClose();
    review({ make: (feeRate) => backend.planRingUpdate({ ...req, ...(feeRate ? { feeRate } : {}) }) });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Add a Site"
      titleIcon="webring"
      icon={<ActionIcon name="webring" size={32} />}
      description={
        <>
          <h3>Add a site to {ring.title}?</h3>
          <p>You list it; it's in the ring once its own next version lists {ring.title} back. Until then it shows here as listed.</p>
        </>
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" action="webring" onClick={add} disabled={!member || !!ringMemberProblem(site, listed)}>Add…</Button>
        </>
      }
    >
      <form
        className="sign-dialog__form"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <Field label="Site" error={problem} hint="Its name, like maya.ltc.">
          <TextInput value={site} onChange={(e) => setSite(e.target.value)} placeholder="maya.ltc" autoCapitalize="off" spellCheck={false} data-autofocus="" />
        </Field>
      </form>
    </Dialog>
  );
}
