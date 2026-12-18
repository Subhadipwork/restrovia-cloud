'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Android } from '@/components/ui/android';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { Choices, EMPTY, type TablePage } from './table-page';
import { isDark } from './table-page-preview';

type Layout = NonNullable<TablePage['menu_layout']>;
type Theme = NonNullable<TablePage['menu_theme']>;

/** The guest games, by the ids the POS uses (TABLE_GAMES in restrovia-pos). */
const GAMES: { id: string; label: string; hint: string }[] = [
  { id: 'sudoku', label: 'Mini sudoku', hint: 'Easy, medium or hard' },
  { id: 'memory', label: 'Food match', hint: 'Find the pairs' },
  { id: 'xo', label: 'Tic-tac-toe', hint: 'Vs phone or 2 players' },
  { id: 'four', label: 'Four in a row', hint: 'Vs phone or 2 players' },
  { id: 'dots', label: 'Dots and boxes', hint: 'Vs phone or 2 players' },
  { id: 'slide', label: 'Slide puzzle', hint: '3 × 3 or 4 × 4' }
];

const GAMES_LINE =
  'Sudoku, food match, tic-tac-toe, four in a row, dots and boxes and a slide puzzle, on the table page and the order screen.';

const LAYOUTS: { id: Layout; label: string; hint: string }[] = [
  { id: 'list', label: 'List', hint: 'Photo beside each dish' },
  { id: 'grid', label: 'Grid', hint: 'Two photo cards a row' },
  { id: 'photo', label: 'Big photos', hint: 'A wide photo on top' },
  { id: 'compact', label: 'Text only', hint: 'Like a printed menu' }
];

const THEMES: { id: Theme; label: string; hint: string }[] = [
  { id: 'auto', label: 'Auto', hint: "Follows the guest's phone" },
  { id: 'light', label: 'Light', hint: 'Always white' },
  { id: 'dark', label: 'Dark', hint: 'Always charcoal' },
  { id: 'cream', label: 'Cream', hint: 'Warm paper' }
];

type Palette = {
  bg: string;
  card: string;
  text: string;
  muted: string;
  line: string;
  accent: string;
  ok: string;
};

/** The guest menu's colours for each background, as gateway/site/order.css in restrovia-pos draws them. */
const PALETTES: Record<Exclude<Theme, 'auto'>, Palette> = {
  light: {
    bg: '#fafafa',
    card: '#ffffff',
    text: '#1c1917',
    muted: '#57534e',
    line: '#e7e5e4',
    accent: '#b45309',
    ok: '#15803d'
  },
  dark: {
    bg: '#0c0a09',
    card: '#1c1917',
    text: '#fafaf9',
    muted: '#a8a29e',
    line: '#292524',
    accent: '#f59e0b',
    ok: '#4ade80'
  },
  cream: {
    bg: '#f4ecdf',
    card: '#fffaf2',
    text: '#2b2118',
    muted: '#6b5a48',
    line: '#e4d6bf',
    accent: '#9a3412',
    ok: '#15803d'
  }
};

const SERIF = 'Georgia, "Times New Roman", serif';

/** Menu lettering for each table page style: the café name, category titles and dish names. */
const LETTERING: Record<
  TablePage['style'],
  { title: React.CSSProperties; cat: React.CSSProperties; name: React.CSSProperties }
> = {
  default: { title: {}, cat: {}, name: {} },
  classic: {
    title: { fontFamily: SERIF, fontVariant: 'small-caps', letterSpacing: '0.03em' },
    cat: { fontFamily: SERIF, fontVariant: 'small-caps', letterSpacing: '0.03em' },
    name: { fontFamily: SERIF }
  },
  editorial: {
    title: { fontFamily: SERIF, fontWeight: 500, fontSize: 30 },
    cat: { fontFamily: SERIF, fontWeight: 500, fontStyle: 'italic', fontSize: 21 },
    name: { fontFamily: SERIF, fontWeight: 600 }
  },
  modern: {
    title: { textTransform: 'uppercase', letterSpacing: '0.08em' },
    cat: { textTransform: 'uppercase', letterSpacing: '0.08em', fontSize: 15 },
    name: {}
  }
};

const DISHES = [
  {
    name: 'Cappuccino',
    price: '₹180',
    desc: 'Double shot, silky steamed milk',
    emoji: '☕',
    tint: '#d9b98f',
    veg: true
  },
  {
    name: 'Masala chai',
    price: '₹60',
    desc: 'Ginger and cardamom, slow brewed',
    emoji: '🍵',
    tint: '#e6cf9f',
    veg: true
  },
  {
    name: 'Chicken sandwich',
    price: '₹220',
    desc: 'Grilled, with mint mayo',
    emoji: '🥪',
    tint: '#efc383',
    veg: false
  },
  {
    name: 'Chocolate brownie',
    price: '₹150',
    desc: 'Served warm with ice cream',
    emoji: '🍫',
    tint: '#c9967a',
    veg: true
  }
];

/** A small drawing of each layout for its choice button. */
function LayoutSketch({ layout }: { layout: Layout }) {
  const bar = 'bg-foreground/25 h-1 rounded-full';
  const photo = 'rounded-[3px] bg-amber-500/45';
  return (
    <span className='bg-muted/60 mb-2 flex h-14 flex-col gap-1 rounded-md p-1.5' aria-hidden>
      {layout === 'list' &&
        [0, 1].map((i) => (
          <span key={i} className='bg-background flex flex-1 items-center gap-1 rounded-[4px] p-1'>
            <span className='flex flex-1 flex-col gap-0.5'>
              <span className={cn(bar, 'w-3/4')} />
              <span className={cn(bar, 'w-1/3')} />
            </span>
            <span className={cn(photo, 'size-4')} />
          </span>
        ))}
      {layout === 'grid' && (
        <span className='grid flex-1 grid-cols-2 gap-1'>
          {[0, 1].map((i) => (
            <span key={i} className='bg-background flex flex-col gap-0.5 rounded-[4px] p-1'>
              <span className={cn(photo, 'flex-1')} />
              <span className={cn(bar, 'w-2/3')} />
            </span>
          ))}
        </span>
      )}
      {layout === 'photo' && (
        <span className='bg-background flex flex-1 flex-col gap-0.5 rounded-[4px] p-1'>
          <span className={cn(photo, 'flex-1')} />
          <span className={cn(bar, 'w-1/2')} />
        </span>
      )}
      {layout === 'compact' && (
        <span className='bg-background flex flex-1 flex-col justify-around rounded-[4px] px-1'>
          {[0, 1, 2].map((i) => (
            <span key={i} className='flex items-center justify-between gap-1'>
              <span className={cn(bar, 'w-1/2')} />
              <span className={cn(bar, 'w-1/6')} />
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

function ThemeSwatch({ theme }: { theme: Theme }) {
  if (theme === 'auto') {
    return (
      <span className='mb-2 flex h-8 overflow-hidden rounded-md border' aria-hidden>
        <span className='flex-1' style={{ background: PALETTES.light.bg }} />
        <span className='flex-1' style={{ background: PALETTES.dark.bg }} />
      </span>
    );
  }
  const p = PALETTES[theme];
  return (
    <span
      className='mb-2 flex h-8 items-center gap-1 rounded-md border px-1.5'
      style={{ background: p.bg }}
      aria-hidden
    >
      <span
        className='h-5 flex-1 rounded-[4px]'
        style={{ background: p.card, border: `1px solid ${p.line}` }}
      />
      <span className='size-2.5 rounded-full' style={{ background: p.accent }} />
    </span>
  );
}

/** Width and height of the Android frame, and where its screen sits inside it. */
const FRAME = { width: 433, height: 882, screen: { x: 9, y: 14, width: 360, height: 800 } };
const pct = (part: number, whole: number) => `${(part / whole) * 100}%`;

function DietMark({ veg }: { veg: boolean }) {
  const colour = veg ? '#15803d' : '#b91c1c';
  return (
    <span
      className='mb-1 grid size-3.5 place-items-center rounded-[3px] border-[1.5px]'
      style={{ borderColor: colour }}
      aria-hidden
    >
      <span className='size-1.5 rounded-full' style={{ background: colour }} />
    </span>
  );
}

function AddButton({ p, className }: { p: Palette; className?: string }) {
  return (
    <span
      className={cn(
        'grid h-[30px] place-items-center rounded-[9px] border text-[12px] font-extrabold tracking-wide shadow-[0_3px_10px_rgba(0,0,0,0.12)]',
        className
      )}
      style={{ background: p.card, borderColor: p.line, color: p.ok }}
    >
      ADD
    </span>
  );
}

function Photo({ dish, className }: { dish: (typeof DISHES)[number]; className?: string }) {
  return (
    <span
      className={cn('grid place-items-center', className)}
      style={{
        background: `linear-gradient(135deg, ${dish.tint}, color-mix(in srgb, ${dish.tint} 60%, #000))`
      }}
      aria-hidden
    >
      <span className='text-[34px] drop-shadow-sm'>{dish.emoji}</span>
    </span>
  );
}

/** The guest menu on a phone in the chosen layout, background, colour and lettering. */
function MenuPreview({
  storeName,
  page,
  layout,
  theme
}: {
  storeName: string;
  page: Partial<TablePage>;
  layout: Layout;
  theme: Theme;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.6);
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const fit = () => setScale((node.clientWidth * FRAME.screen.width) / FRAME.width / 360);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const p = PALETTES[theme === 'auto' ? 'light' : theme];
  const brand = /^#[0-9a-f]{6}$/i.test(page.colour ?? '') ? page.colour! : '';
  const accent = brand || p.accent;
  const head = brand || '#b45309';
  const onHead = isDark(head) ? '#ffffff' : '#1c1917';
  const letters = LETTERING[page.style ?? 'default'] ?? LETTERING.default;
  const name = page.title || storeName || 'Your café';
  const card: React.CSSProperties = { background: p.card, borderColor: p.line };

  const body = (dish: (typeof DISHES)[number], short = false) => (
    <span className='block min-w-0'>
      <DietMark veg={dish.veg} />
      <span className='block text-[15.5px] leading-tight font-bold' style={letters.name}>
        {dish.name}
      </span>
      <span className='mt-1 block text-[15px] font-bold'>{dish.price}</span>
      {!short && (
        <span className='mt-1 block truncate text-[13px]' style={{ color: p.muted }}>
          {dish.desc}
        </span>
      )}
    </span>
  );

  const { screen } = FRAME;
  return (
    <div
      ref={box}
      className='relative mx-auto w-full'
      style={{ aspectRatio: `${FRAME.width} / ${FRAME.height}` }}
      role='img'
      aria-label='Preview of the menu'
    >
      <Android className='absolute inset-0 size-full' />
      <div
        className='absolute overflow-hidden'
        style={{
          left: pct(screen.x, FRAME.width),
          top: pct(screen.y, FRAME.height),
          width: pct(screen.width, FRAME.width),
          height: pct(screen.height, FRAME.height),
          borderRadius: '9% / 4%'
        }}
      >
        <div
          className='relative h-[800px] w-[360px] origin-top-left overflow-hidden px-4 pt-7 font-sans text-[16px] leading-[1.45]'
          style={{ transform: `scale(${scale})`, background: p.bg, color: p.text }}
        >
          <div
            className='relative overflow-hidden rounded-[22px] px-4 pt-4 pb-5'
            style={{
              background: `linear-gradient(135deg, ${head}, color-mix(in srgb, ${head} 55%, #000))`,
              color: onHead
            }}
          >
            <span
              className='absolute -top-20 -right-14 size-52 rounded-full bg-current opacity-10'
              aria-hidden
            />
            <div className='relative flex items-center gap-3.5'>
              <span
                className='grid size-14 shrink-0 place-items-center rounded-full border-[3px] border-white/90 bg-white text-2xl font-extrabold'
                style={{ color: head }}
              >
                {[...name][0]?.toUpperCase()}
              </span>
              <div className='min-w-0'>
                <p className='text-[13px] opacity-80'>Good evening</p>
                <p className='truncate text-[24px] leading-tight font-bold' style={letters.title}>
                  {name}
                </p>
                <span className='mt-1 inline-block rounded-full bg-black/20 px-2.5 py-0.5 text-[12.5px]'>
                  Table 4
                </span>
              </div>
            </div>
          </div>

          <div
            className='mt-3 rounded-[14px] border px-4 py-2.5 text-[14px]'
            style={{ ...card, color: p.muted }}
          >
            Search the menu
          </div>
          <div
            className='mt-1 flex gap-5 border-b text-[15px] font-semibold'
            style={{ borderColor: p.line }}
          >
            {['All', 'Coffee', 'Snacks', 'Desserts'].map((tab, i) => (
              <span
                key={tab}
                className='border-b-[3px] pt-2.5 pb-2'
                style={{
                  borderColor: i === 0 ? accent : 'transparent',
                  color: i === 0 ? p.text : p.muted
                }}
              >
                {tab}
              </span>
            ))}
          </div>

          <p
            className='mt-4 mb-2.5 flex items-center gap-2.5 text-[18px] font-extrabold'
            style={letters.cat}
          >
            Today&apos;s picks
            <span
              className='rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold'
              style={{ borderColor: p.line, color: p.muted }}
            >
              {DISHES.length}
            </span>
          </p>

          {layout === 'list' && (
            <div className='flex flex-col gap-3'>
              {DISHES.slice(0, 3).map((dish) => (
                <div
                  key={dish.name}
                  className='flex items-start gap-3.5 rounded-[18px] border p-3.5 shadow-sm'
                  style={card}
                >
                  <div className='min-w-0 flex-1'>{body(dish)}</div>
                  <div className='relative w-[100px] shrink-0 pb-3.5'>
                    <Photo dish={dish} className='size-[100px] rounded-2xl' />
                    <AddButton p={p} className='absolute inset-x-2.5 bottom-0' />
                  </div>
                </div>
              ))}
            </div>
          )}

          {layout === 'grid' && (
            <div className='grid grid-cols-2 gap-3'>
              {DISHES.map((dish) => (
                <div
                  key={dish.name}
                  className='flex flex-col gap-2.5 rounded-[18px] border p-2.5 shadow-sm'
                  style={card}
                >
                  <div className='relative pb-3.5'>
                    <Photo dish={dish} className='aspect-square w-full rounded-xl' />
                    <AddButton p={p} className='absolute inset-x-2.5 bottom-0' />
                  </div>
                  {body(dish, true)}
                </div>
              ))}
            </div>
          )}

          {layout === 'photo' && (
            <div className='flex flex-col gap-3'>
              {DISHES.slice(0, 2).map((dish) => (
                <div
                  key={dish.name}
                  className='flex flex-col gap-3 rounded-[18px] border p-3 shadow-sm'
                  style={card}
                >
                  <div className='relative'>
                    <Photo dish={dish} className='aspect-video w-full rounded-[14px]' />
                    <AddButton p={p} className='absolute right-2.5 bottom-2.5 w-[124px]' />
                  </div>
                  {body(dish)}
                </div>
              ))}
            </div>
          )}

          {layout === 'compact' && (
            <div className='overflow-hidden rounded-[18px] border' style={card}>
              {DISHES.map((dish, i) => (
                <div
                  key={dish.name}
                  className={cn('flex items-center gap-3 px-3.5 py-3', i > 0 && 'border-t')}
                  style={{ borderColor: p.line }}
                >
                  <div className='min-w-0 flex-1'>{body(dish)}</div>
                  <AddButton p={p} className='w-[84px] shrink-0' />
                </div>
              ))}
            </div>
          )}

          <div
            className='absolute inset-x-4 bottom-6 flex items-center justify-between rounded-full px-5 py-3.5 text-[15px] font-bold shadow-lg'
            style={{ background: accent, color: isDark(accent) ? '#ffffff' : '#1c1917' }}
          >
            <span>2 items · ₹240</span>
            <span>View order</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Outlet → Table QR → Ordering → Menu design: how dishes sit on the guest's phone and the menu's
 * background. Saved with the table page, so colour and lettering come from Table page → Design.
 */
export function MenuDesignCard({
  storeId,
  storeName,
  stored,
  gamesAddon,
  canEdit,
  saving,
  onSave
}: {
  storeId: string;
  storeName: string;
  stored: Partial<TablePage> | null | undefined;
  /** Whether the store has the Games add-on (`table_games`). */
  gamesAddon: boolean;
  canEdit: boolean;
  saving: boolean;
  onSave: (page: TablePage) => void;
}) {
  const [layout, setLayout] = useState<Layout>(stored?.menu_layout ?? 'list');
  const [theme, setTheme] = useState<Theme>(stored?.menu_theme ?? 'auto');
  const [games, setGames] = useState(stored?.games !== false);
  const known = typeof stored?.menu_layout === 'string';
  // A POS from before the games does not send the switch, and would drop it.
  const gamesKnown = typeof stored?.games === 'boolean';
  const [hidden, setHidden] = useState<string[]>(stored?.hidden_games ?? []);
  const hiddenKnown = Array.isArray(stored?.hidden_games);
  const shown = GAMES.filter((game) => !hidden.includes(game.id));
  const changed =
    layout !== stored?.menu_layout ||
    theme !== stored?.menu_theme ||
    (gamesKnown && games !== stored?.games) ||
    (hiddenKnown && hidden.join() !== (stored?.hidden_games ?? []).join());
  const off = !canEdit || saving || !known;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Menu design</CardTitle>
        <CardDescription>
          {known
            ? 'How the menu looks on guests’ phones after they scan.'
            : 'Update the POS to choose the menu design here.'}
          {!canEdit && known && ' Only the café owner can change it.'}
        </CardDescription>
      </CardHeader>
      <CardContent className='grid gap-6 md:grid-cols-[minmax(0,1fr)_240px]'>
        <div className='flex flex-col gap-5'>
          <div className='grid gap-2'>
            <Label>Dishes</Label>
            <Choices<Layout>
              label='How dishes are shown'
              value={layout}
              onChange={setLayout}
              disabled={off}
              columns='grid-cols-2 sm:grid-cols-4'
              options={LAYOUTS.map((l) => ({
                id: l.id,
                body: (
                  <>
                    <LayoutSketch layout={l.id} />
                    <span className='block text-sm font-medium'>{l.label}</span>
                    <span className='text-muted-foreground block text-xs'>{l.hint}</span>
                  </>
                )
              }))}
            />
          </div>
          <div className='grid gap-2'>
            <Label>Background</Label>
            <Choices<Theme>
              label='Menu background'
              value={theme}
              onChange={setTheme}
              disabled={off}
              columns='grid-cols-2 sm:grid-cols-4'
              options={THEMES.map((t) => ({
                id: t.id,
                body: (
                  <>
                    <ThemeSwatch theme={t.id} />
                    <span className='block text-sm font-medium'>{t.label}</span>
                    <span className='text-muted-foreground block text-xs'>{t.hint}</span>
                  </>
                )
              }))}
            />
          </div>
          <div className='flex items-start justify-between gap-4 rounded-lg border p-3'>
            <div className='grid gap-1'>
              <Label htmlFor='menu-games'>Games while they wait</Label>
              <p className='text-muted-foreground text-xs'>
                {!gamesAddon ? (
                  <>
                    {GAMES_LINE} Add Games from the{' '}
                    <Link
                      className='text-foreground underline'
                      href={`/dashboard/${storeId}/marketplace`}
                    >
                      Marketplace
                    </Link>
                    .
                  </>
                ) : gamesKnown ? (
                  GAMES_LINE
                ) : (
                  'Update the POS to turn the games on or off here.'
                )}
              </p>
            </div>
            <Switch
              id='menu-games'
              checked={gamesAddon && games}
              onCheckedChange={(on) => setGames(on)}
              disabled={off || !gamesAddon || !gamesKnown}
            />
          </div>
          {gamesAddon && gamesKnown && games && (
            <div className='grid gap-2'>
              <Label>Which games guests see</Label>
              <div className='grid gap-2 sm:grid-cols-2'>
                {GAMES.map((game) => (
                  <div
                    key={game.id}
                    className={cn(
                      'flex items-start gap-3 rounded-lg border p-3',
                      (off || !hiddenKnown) && 'opacity-60'
                    )}
                  >
                    <Checkbox
                      id={`menu-game-${game.id}`}
                      className='mt-0.5'
                      checked={!hidden.includes(game.id)}
                      disabled={off || !hiddenKnown}
                      onCheckedChange={(on) =>
                        setHidden((was) =>
                          GAMES.map((g) => g.id).filter((id) =>
                            id === game.id ? !on : was.includes(id)
                          )
                        )
                      }
                    />
                    <Label htmlFor={`menu-game-${game.id}`} className='grid gap-0.5 font-normal'>
                      <span className='text-sm font-medium'>{game.label}</span>
                      <span className='text-muted-foreground text-xs'>{game.hint}</span>
                    </Label>
                  </div>
                ))}
              </div>
              <p className='text-muted-foreground text-xs'>
                {!hiddenKnown
                  ? 'Update the POS to choose which games guests see.'
                  : shown.length === 0
                    ? 'No game is ticked, so guests will not see the games.'
                    : 'Games for two can be played against the phone or by two guests on one phone.'}
              </p>
            </div>
          )}
          <p className='text-muted-foreground text-xs'>
            Your colour and lettering come from{' '}
            <Link
              className='text-foreground underline'
              href={`/dashboard/${storeId}/table-qr/design`}
            >
              Table page → Design
            </Link>
            . Dishes without a photo show a drawing.
          </p>
          {canEdit && known && (
            <div>
              <Button
                disabled={saving || !changed}
                onClick={() =>
                  onSave({
                    ...EMPTY,
                    ...stored,
                    menu_layout: layout,
                    menu_theme: theme,
                    ...(gamesKnown && { games }),
                    ...(hiddenKnown && { hidden_games: hidden })
                  } as TablePage)
                }
              >
                Save menu design
              </Button>
            </div>
          )}
        </div>
        <div className='mx-auto w-full max-w-[240px]'>
          <MenuPreview storeName={storeName} page={stored ?? {}} layout={layout} theme={theme} />
          {theme === 'auto' && (
            <p className='text-muted-foreground mt-2 text-center text-xs'>
              Shown light; dark phones see it dark.
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
