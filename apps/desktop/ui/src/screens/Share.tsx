// ni-desktop-ui — Share…: how to send someone a site. Friends with the app type the name; everyone else gets the link
// (Backend.shareLink: the site's own host on this network) and its QR code. The demo has no link: its names live only
// in this browser, and the dialog says so instead of offering one that leads nowhere.

import { useShareLink } from '../app/data';
import { useCopy } from '../ui/hooks';
import { Dialog } from '../ui/dialog';
import { ActionIcon } from '../ui/icons/actions';
import { MonoId } from '../ui/ids';
import { Button, Callout, Group, SkeletonLines } from '../ui/primitives';
import { QrCode } from '../ui/qr';

export function ShareDialog({ name, onClose }: { name: string; onClose: () => void }) {
  const link = useShareLink(name);
  const { copied, copy } = useCopy();
  const url = link.data ?? null;
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Share ${name}`}
      titleIcon="share"
      icon={<ActionIcon name="share" size={32} />}
      description={
        <>
          <h3>Share {name}</h3>
          <p>Friends with the app can type <b>{name}</b> in Go to.{url ? ' Anyone else can open the link below in any browser.' : ''}</p>
        </>
      }
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" action="share" disabled={link.isPending} onClick={() => copy(url ?? name)}>
            {copied ? 'Copied' : url ? 'Copy Link' : 'Copy the Name'}
          </Button>
        </>
      }
    >
      <div className="share">
        {link.isPending ? (
          <SkeletonLines lines={3} />
        ) : url ? (
          <Group label="Link">
            <div className="share__link">
              <QrCode text={url} size={140} label={`QR code for ${url}`} />
              <div className="share__text">
                <MonoId value={url} full label="Copy link" />
                <p className="hint">Scan it with a phone, or paste it in a message. It always shows the newest version.</p>
              </div>
            </div>
          </Group>
        ) : (
          <Callout tone="info" title="No link in the demo">
            {name} and its site live only in this browser, so there's no link anyone else could open. In the app, on the
            Playground, every site has one, with a QR code.
          </Callout>
        )}
      </div>
    </Dialog>
  );
}
