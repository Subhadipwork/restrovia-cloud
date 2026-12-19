'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import { useCan } from '@/features/auth/use-admin';
import { normalisePhone, waNumber } from '@/features/leads/labels';
import { errorMessage } from '@/lib/api-client';
import { formatDateTime } from '@/lib/display';
import { type StoreDetail, useCreateRecoveryCode } from './api';
import { copyText } from './password-field';

/** The message support sends the owner with the code, ready for WhatsApp. */
export function recoveryCodeMessage(storeName: string, code: string, expiresAt: string) {
  return [
    `Your Restrovia recovery code for ${storeName || 'your café'}: ${code}`,
    `On the Restrovia POS setup screen, choose "Sign in", then "I have a code from Restrovia support", and type this code. It works once, until ${formatDateTime(expiresAt)}.`,
    'Don’t share this code with anyone else.'
  ].join('\n\n');
}

/**
 * For an owner who can't sign in on a reinstalled POS any other way: no owner-portal password and
 * no confirmed café email. The code works once, for 24 hours, and only for this café.
 */
export function RecoveryCodeButton({ data }: { data: StoreDetail }) {
  const canMake = useCan('stores.devices');
  const [open, setOpen] = useState(false);
  if (!canMake || data.store.status === 'deleted') return null;
  return (
    <>
      <Button size='sm' variant='outline' onClick={() => setOpen(true)}>
        Recovery code
      </Button>
      {open && <RecoveryCodeDialog data={data} onClose={() => setOpen(false)} />}
    </>
  );
}

function RecoveryCodeDialog({ data, onClose }: { data: StoreDetail; onClose: () => void }) {
  const { store } = data;
  const create = useCreateRecoveryCode(store.id);
  const made = create.data;
  const message = made ? recoveryCodeMessage(store.name, made.code, made.expires_at) : '';
  const phone = store.phone ? waNumber(normalisePhone(store.phone)) : '';
  const whatsapp = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;

  const makeCode = () =>
    create.mutate(undefined, { onError: (err) => toast.error(errorMessage(err)) });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>Recovery code for the owner</DialogTitle>
          <DialogDescription>
            For an owner who can&rsquo;t sign in on a reinstalled POS: no owner-portal password and
            no confirmed café email. Check you are talking to the café&rsquo;s owner first. The code
            works once, for 24 hours, and only for this café. Making a new code stops the last one.
          </DialogDescription>
        </DialogHeader>
        {made ? (
          <div className='flex flex-col gap-3'>
            <div className='bg-muted rounded-md p-4 text-center'>
              <div className='font-mono text-2xl font-semibold tracking-widest'>{made.code}</div>
              <div className='text-muted-foreground mt-1 text-xs'>
                Works until {formatDateTime(made.expires_at)}. It won&rsquo;t be shown again.
              </div>
            </div>
            <pre className='bg-muted/50 text-muted-foreground rounded-md p-3 text-xs whitespace-pre-wrap'>
              {message}
            </pre>
          </div>
        ) : null}
        <DialogFooter className='gap-2'>
          {made ? (
            <>
              <Button variant='outline' onClick={() => copyText(made.code, 'Code')}>
                Copy code
              </Button>
              <Button variant='outline' onClick={() => copyText(message, 'Message')}>
                Copy message
              </Button>
              <a
                href={whatsapp}
                target='_blank'
                rel='noreferrer'
                className={buttonVariants({ variant: 'default' })}
              >
                {phone ? 'Send on WhatsApp' : 'Open WhatsApp'}
              </a>
            </>
          ) : (
            <>
              <Button variant='outline' onClick={onClose}>
                Cancel
              </Button>
              <Button onClick={makeCode} disabled={create.isPending}>
                {create.isPending ? 'Making…' : 'Make a code'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
