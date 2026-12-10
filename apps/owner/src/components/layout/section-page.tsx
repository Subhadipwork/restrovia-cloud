'use client';

import { useState } from 'react';
import { Icons } from '@/components/icons';
import { AnimatedList } from '@/components/ui/animated-list';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

export type SectionTone = 'orange' | 'amber' | 'cyan' | 'emerald' | 'violet' | 'sky' | 'rose';

/** Each guest-facing section has its own colour: on its sidebar icon, page label and card icons. */
export const TONES: Record<SectionTone, { chip: string; text: string; bar: string }> = {
  orange: {
    chip: 'bg-orange-500/10 text-orange-600 dark:text-orange-400',
    text: 'text-orange-600 dark:text-orange-400',
    bar: 'border-l-orange-500'
  },
  amber: {
    chip: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
    text: 'text-amber-600 dark:text-amber-400',
    bar: 'border-l-amber-500'
  },
  cyan: {
    chip: 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400',
    text: 'text-cyan-600 dark:text-cyan-400',
    bar: 'border-l-cyan-500'
  },
  emerald: {
    chip: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    text: 'text-emerald-600 dark:text-emerald-400',
    bar: 'border-l-emerald-500'
  },
  violet: {
    chip: 'bg-violet-500/10 text-violet-600 dark:text-violet-400',
    text: 'text-violet-600 dark:text-violet-400',
    bar: 'border-l-violet-500'
  },
  sky: {
    chip: 'bg-sky-500/10 text-sky-600 dark:text-sky-400',
    text: 'text-sky-600 dark:text-sky-400',
    bar: 'border-l-sky-500'
  },
  rose: {
    chip: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
    text: 'text-rose-600 dark:text-rose-400',
    bar: 'border-l-rose-500'
  }
};

type IconName = keyof typeof Icons;

export type HowItWorks = {
  title: string;
  intro: string;
  points: { icon: IconName; title: string; text: string }[];
};

export function IconChip({
  icon,
  tone,
  size = 'md'
}: {
  icon: IconName;
  tone: SectionTone;
  size?: 'sm' | 'md' | 'lg';
}) {
  const Icon = Icons[icon];
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-lg',
        TONES[tone].chip,
        size === 'sm' && 'size-7 [&_svg]:size-4',
        size === 'md' && 'size-9 [&_svg]:size-5',
        size === 'lg' && 'size-12 rounded-full [&_svg]:size-6'
      )}
    >
      <Icon />
    </span>
  );
}

function HowItWorksButton({
  how,
  tone,
  icon
}: {
  how: HowItWorks;
  tone: SectionTone;
  icon: IconName;
}) {
  const [open, setOpen] = useState(false);
  const Icon = Icons[icon];
  return (
    <>
      <Button
        variant='outline'
        size='sm'
        className='h-7 gap-1.5 px-2 text-xs'
        onClick={() => setOpen(true)}
      >
        <Icon className={cn('size-3.5', TONES[tone].text)} />
        How it works
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className='max-h-[85vh] overflow-y-auto sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle className='font-serif text-2xl font-normal'>{how.title}</DialogTitle>
            <DialogDescription>{how.intro}</DialogDescription>
          </DialogHeader>
          <AnimatedList delay={180} className='flex-col-reverse gap-2'>
            {how.points.map((point) => (
              <div key={point.title} className='bg-card flex gap-3 rounded-xl border p-3'>
                <IconChip icon={point.icon} tone={tone} />
                <div className='min-w-0'>
                  <p className='text-sm font-medium'>{point.title}</p>
                  <p className='text-muted-foreground text-xs'>{point.text}</p>
                </div>
              </div>
            ))}
          </AnimatedList>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * A guest-facing section page: a coloured label, a heading, one line on what it is for, and a
 * "How it works" window. Content sits in a readable column.
 */
export function SectionPage({
  eyebrow,
  tone,
  icon,
  title,
  description,
  how,
  action,
  wide = false,
  children
}: {
  eyebrow: string;
  tone: SectionTone;
  icon: IconName;
  title: string;
  description: string;
  how?: HowItWorks;
  action?: React.ReactNode;
  /** Room for a preview beside the content. */
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className='flex min-w-0 flex-1 flex-col px-4 pt-4 pb-8 md:px-8 md:pt-6'>
      <div className={cn('w-full', wide ? 'max-w-5xl' : 'max-w-3xl')}>
        <div className='mb-6 flex items-start justify-between gap-4'>
          <div className='space-y-2'>
            <p
              className={cn(
                'text-[11px] font-semibold tracking-[0.1em] uppercase',
                TONES[tone].text
              )}
            >
              {eyebrow}
            </p>
            <h1 className='text-2xl font-semibold tracking-tight'>{title}</h1>
            <p className='text-muted-foreground max-w-xl text-sm'>{description}</p>
            {how && <HowItWorksButton how={how} tone={tone} icon={icon} />}
          </div>
          {action && <div className='shrink-0'>{action}</div>}
        </div>
        <div className='space-y-4'>{children}</div>
      </div>
    </div>
  );
}

/** A card in a section page: an icon chip and a title, then its fields. */
export function SectionCard({
  id,
  icon,
  tone,
  title,
  description,
  action,
  highlight = false,
  children
}: {
  /** An anchor, so a page can link straight to this section. */
  id?: string;
  icon: IconName;
  tone: SectionTone;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  highlight?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className={cn(
        'bg-card scroll-mt-28 rounded-2xl border p-5 transition-shadow duration-150 ease-out hover:shadow-sm',
        highlight && cn('border-l-4', TONES[tone].bar)
      )}
    >
      <div className='flex items-start gap-3'>
        <IconChip icon={icon} tone={tone} />
        <div className='min-w-0 flex-1'>
          <h2 className='text-base font-semibold'>{title}</h2>
          {description && <div className='text-muted-foreground mt-0.5 text-sm'>{description}</div>}
        </div>
        {action}
      </div>
      {children && <div className='mt-4'>{children}</div>}
    </section>
  );
}

/** Nothing set up yet: what the section does and the one button that starts it. */
export function SectionEmpty({
  icon,
  tone,
  title,
  text,
  action
}: {
  icon: IconName;
  tone: SectionTone;
  title: string;
  text: string;
  action?: React.ReactNode;
}) {
  return (
    <div className='bg-muted/40 flex flex-col items-center rounded-2xl border px-6 py-10 text-center'>
      <IconChip icon={icon} tone={tone} size='lg' />
      <h2 className='mt-4 text-base font-semibold'>{title}</h2>
      <p className='text-muted-foreground mt-1 max-w-sm text-sm'>{text}</p>
      {action && <div className='mt-5'>{action}</div>}
    </div>
  );
}
