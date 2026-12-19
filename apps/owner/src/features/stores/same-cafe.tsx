'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { ApiError, errorMessage } from '@/lib/api-client';
import { timeAgo } from '@/lib/display';

export type OwnedCafe = {
  store_id: string;
  name: string;
  address: string | null;
  last_seen_at: string | null;
};
export type SameCafeQuestion = { store: { id: string; name: string }; cafes: OwnedCafe[] };
export type SameCafeAnswer = { move_into_store_id: string } | { separate: true };

/** The question in a `same_cafe` answer: the café being added looks like one the person owns. */
export function sameCafeQuestion(err: unknown): SameCafeQuestion | null {
  if (!(err instanceof ApiError) || err.body.error !== 'same_cafe') return null;
  const body = err.body as unknown as Partial<SameCafeQuestion>;
  return body.store && body.cafes?.length ? { store: body.store, cafes: body.cafes } : null;
}

/** Why moving the café in failed, in words for this choice. */
export function moveError(err: unknown, cafe: string): string {
  const code = err instanceof ApiError ? err.body.error : undefined;
  if (code === 'device_limit')
    return `${cafe}’s plan has no room for another computer, and all of its computers are online. Switch one off in ${cafe} → Computers, or add this one as a separate outlet.`;
  if (code === 'target_over_limit')
    return `${cafe} already has more computers than its plan allows. Switch some off in ${cafe} → Computers first.`;
  if (code === 'cafe_not_found') return `${cafe} is no longer one of your cafés.`;
  return errorMessage(err);
}

const seen = (c: OwnedCafe) =>
  c.last_seen_at ? `POS last seen ${timeAgo(c.last_seen_at)}` : 'POS not seen yet';

/** "Is this My Cafe on a new computer?": move it into that café, or add it as another outlet. */
export function SameCafeChoice({
  question,
  pending,
  error,
  onAnswer
}: {
  question: SameCafeQuestion;
  pending: boolean;
  error: string;
  onAnswer: (answer: SameCafeAnswer) => void;
}) {
  const [chosen, setChosen] = useState(question.cafes[0].store_id);
  const cafe = question.cafes.find((c) => c.store_id === chosen) ?? question.cafes[0];

  return (
    <div className='flex flex-col gap-4'>
      <p className='text-sm'>
        <strong>{question.store.name}</strong> looks like{' '}
        {question.cafes.length === 1 ? <strong>{cafe.name}</strong> : 'a café'}, which you already
        own. If it’s that café on a new or reinstalled computer, move it in: its computer, orders,
        backups and customers join that café, which keeps its plan.
      </p>
      {question.cafes.length === 1 ? (
        <p className='text-muted-foreground text-sm'>
          {[cafe.address, seen(cafe)].filter(Boolean).join(' · ')}
        </p>
      ) : (
        <RadioGroup value={chosen} onValueChange={(value) => setChosen(String(value))}>
          {question.cafes.map((c) => (
            <Label key={c.store_id} className='flex items-start gap-3 rounded-md border p-3'>
              <RadioGroupItem value={c.store_id} />
              <span className='flex flex-col gap-0.5'>
                <span className='font-medium'>{c.name}</span>
                <span className='text-muted-foreground text-xs font-normal'>
                  {[c.address, seen(c)].filter(Boolean).join(' · ')}
                </span>
              </span>
            </Label>
          ))}
        </RadioGroup>
      )}
      {error && (
        <p role='alert' className='text-destructive text-sm'>
          {error}
        </p>
      )}
      <div className='flex flex-col gap-2'>
        <Button
          className='h-auto min-h-9 py-2 whitespace-normal'
          disabled={pending}
          onClick={() => onAnswer({ move_into_store_id: cafe.store_id })}
        >
          {pending ? 'Working…' : `Move it into ${cafe.name}`}
        </Button>
        <Button variant='outline' disabled={pending} onClick={() => onAnswer({ separate: true })}>
          It’s a separate outlet
        </Button>
      </div>
    </div>
  );
}
