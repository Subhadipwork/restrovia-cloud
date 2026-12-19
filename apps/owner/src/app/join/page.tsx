'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { AuthCard, FormError, NewPasswordHint, PasswordInput } from '@/features/auth/auth-card';
import { OWNER_QUERY_KEY, useOwner } from '@/features/auth/use-owner';
import {
  moveError,
  SameCafeChoice,
  sameCafeQuestion,
  type SameCafeAnswer,
  type SameCafeQuestion,
} from '@/features/stores/same-cafe';
import { errorMessage, ownerApi } from '@/lib/api-client';

type Preview = {
  store_name: string;
  /** Null for the owner invite the café's POS sent at sign up. */
  invited_by: string | null;
  email: string;
  role: 'manager' | 'owner';
  expires_at: string;
  account: 'new' | 'existing';
};

/**
 * Opened from an invite email: an owner inviting a manager, or a café's POS inviting the café's
 * email to set up its owner account.
 */
function Join() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const token = useSearchParams().get('token') ?? '';
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [question, setQuestion] = useState<SameCafeQuestion | null>(null);
  const preview = useQuery({
    queryKey: ['owner', 'invite', token],
    queryFn: () => ownerApi<Preview>('/invites/preview', { method: 'POST', body: { token } }),
    enabled: !!token,
    retry: false,
  });
  const me = useOwner();
  const signedIn = me.data ?? null;

  const openCafe = async (storeId: string) => {
    await queryClient.invalidateQueries({ queryKey: ['owner'] });
    router.replace(`/dashboard/${storeId}`);
  };
  const createAccount = useMutation({
    mutationFn: () =>
      ownerApi<{ store_id: string }>('/invites/accept-new', {
        method: 'POST',
        body: { token, name, password },
      }),
    onSuccess: (r) => openCafe(r.store_id),
    onError: (err) => setError(errorMessage(err)),
  });
  const accept = useMutation({
    mutationFn: (answer?: SameCafeAnswer) =>
      ownerApi<{ store_id: string }>('/invites/accept', {
        method: 'POST',
        body: { token, ...answer },
      }),
    onSuccess: (r) => openCafe(r.store_id),
    onError: (err, answer) => {
      const asked = sameCafeQuestion(err);
      if (asked) return setQuestion(asked);
      const cafe =
        answer && 'move_into_store_id' in answer
          ? question?.cafes.find((c) => c.store_id === answer.move_into_store_id)
          : undefined;
      setError(cafe ? moveError(err, cafe.name) : errorMessage(err));
    },
  });
  const here = `/join?token=${token}`;
  const signInHref = `/sign-in?next=${encodeURIComponent(here)}`;
  // A new person has no password yet, so after signing out they choose one on this page.
  const switchAccount = useMutation({
    mutationFn: () => ownerApi('/auth/logout', { method: 'POST' }),
    onSettled: () => {
      queryClient.setQueryData(OWNER_QUERY_KEY, null);
      if (preview.data?.account === 'new') router.replace(here);
      else router.push(signInHref);
    },
  });

  if (!token) {
    return (
      <AuthCard title="This link is incomplete">
        <p className="text-sm">Open the link from the invite email again.</p>
      </AuthCard>
    );
  }
  if (preview.isPending) {
    return (
      <AuthCard title="Opening your invite">
        <Skeleton className="h-24" role="status" aria-label="Loading invite" />
      </AuthCard>
    );
  }
  if (preview.error) {
    return (
      <AuthCard title="This invite can’t be used">
        <p className="text-sm">{errorMessage(preview.error)}</p>
      </AuthCard>
    );
  }

  const invite = preview.data;
  const role = invite.role === 'manager' ? 'a manager' : 'an owner';
  const fromPos = invite.invited_by === null;
  const title = fromPos ? 'Set up your owner account' : `Join ${invite.store_name}`;
  const intro = fromPos ? (
    <>
      <strong>{invite.store_name}</strong> was set up on Restrovia POS with{' '}
      <strong>{invite.email}</strong>. Your owner account shows the café’s sales and orders online,
      and gets the café back if its computer is ever replaced.
    </>
  ) : (
    <>
      {invite.invited_by} invited <strong>{invite.email}</strong> to see{' '}
      <strong>{invite.store_name}</strong> on Restrovia as {role}.
    </>
  );

  if (invite.account === 'new' && !signedIn) {
    return (
      <AuthCard
        title={title}
        description={<>{intro} Choose your name and a password. You’ll sign in with this email.</>}
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            setError('');
            createAccount.mutate();
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="name">Your name</Label>
            <Input
              id="name"
              autoComplete="name"
              required
              autoFocus
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="password">Password</Label>
            <PasswordInput
              id="password"
              autoComplete="new-password"
              value={password}
              onChange={setPassword}
            />
            <NewPasswordHint />
          </div>
          <FormError message={error} />
          <Button
            type="submit"
            size="lg"
            disabled={createAccount.isPending || !name.trim() || password.length < 8}
          >
            {createAccount.isPending
              ? 'Saving…'
              : fromPos
                ? 'Set up my owner account'
                : 'Join the café'}
          </Button>
        </form>
      </AuthCard>
    );
  }

  if (me.isPending) {
    return (
      <AuthCard title={title} description={intro}>
        <Skeleton className="h-10" role="status" aria-label="Checking your sign-in" />
      </AuthCard>
    );
  }

  if (!signedIn) {
    return (
      <AuthCard
        title={title}
        description={<>{intro} Sign in with that email to accept.</>}
      >
        <Button size="lg" className="w-full" onClick={() => router.push(signInHref)}>
          Sign in to accept
        </Button>
      </AuthCard>
    );
  }

  if (signedIn.email.toLowerCase() !== invite.email.toLowerCase()) {
    return (
      <AuthCard
        title="This invite is for another email"
        description={
          <>
            {intro} You’re signed in as <strong>{signedIn.email}</strong>.
          </>
        }
      >
        <div className="flex flex-col gap-2">
          <Button
            size="lg"
            disabled={switchAccount.isPending}
            onClick={() => switchAccount.mutate()}
          >
            {invite.account === 'new'
              ? `Sign out and join as ${invite.email}`
              : `Sign out and sign in as ${invite.email}`}
          </Button>
          <Button variant="ghost" onClick={() => router.replace('/dashboard/overview')}>
            Not now
          </Button>
        </div>
      </AuthCard>
    );
  }

  if (question) {
    return (
      <AuthCard
        title={`Is this ${question.cafes.length === 1 ? question.cafes[0].name : 'one of your cafés'} on a new computer?`}
      >
        <SameCafeChoice
          question={question}
          pending={accept.isPending}
          error={error}
          onAnswer={(answer) => {
            setError('');
            accept.mutate(answer);
          }}
        />
      </AuthCard>
    );
  }

  return (
    <AuthCard title={title} description={intro}>
      <div className="flex flex-col gap-4">
        <FormError message={error} />
        <Button
          size="lg"
          disabled={accept.isPending}
          onClick={() => {
            setError('');
            accept.mutate(undefined);
          }}
        >
          {accept.isPending ? 'Accepting…' : 'Accept the invite'}
        </Button>
      </div>
    </AuthCard>
  );
}

export default function JoinPage() {
  return (
    <Suspense>
      <Join />
    </Suspense>
  );
}
