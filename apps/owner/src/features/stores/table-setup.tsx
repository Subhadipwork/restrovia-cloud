'use client';

import type { TableQrAction, TableQrOrdering } from '@restrovia/shared';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';

export type PortalTable = {
  id: string;
  number: string;
  floor: string | null;
  capacity: number | null;
  active: boolean;
};

export type TableQrRules = { only_tables_in_use: boolean };

const MAX_RUN = 100;

/** FloCafe's table id format. The portal picks the id, so a change the POS gets twice adds one table. */
function newTableId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return `tbl-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function seatsFrom(value: string): number | null {
  const seats = Number(value);
  return Number.isInteger(seats) && seats >= 1 && seats <= 999 ? seats : null;
}

function FormField({
  id,
  label,
  hint,
  children
}: {
  id: string;
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className='flex flex-col gap-1.5'>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className='text-muted-foreground text-xs'>{hint}</p>}
    </div>
  );
}

function FloorInput({
  id,
  value,
  floors,
  onChange
}: {
  id: string;
  value: string;
  floors: string[];
  onChange: (v: string) => void;
}) {
  return (
    <>
      <Input
        id={id}
        list={`${id}-floors`}
        maxLength={100}
        value={value}
        placeholder='No floor'
        onChange={(e) => onChange(e.target.value)}
      />
      <datalist id={`${id}-floors`}>
        {floors.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
      </datalist>
    </>
  );
}

function Problem({ text }: { text: string }) {
  return text ? (
    <p role='alert' className='text-destructive text-sm'>
      {text}
    </p>
  ) : null;
}

/** Add one table, or a run such as T1 to T10. Names already used on the POS are refused here first. */
export function AddTablesDialog({
  open,
  onOpenChange,
  floors,
  taken,
  saving,
  onAdd
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  floors: string[];
  taken: Map<string, PortalTable>;
  saving: boolean;
  onAdd: (actions: TableQrAction[]) => void;
}) {
  const [run, setRun] = useState(false);
  const [name, setName] = useState('');
  const [prefix, setPrefix] = useState('T');
  const [from, setFrom] = useState('1');
  const [to, setTo] = useState('10');
  const [floor, setFloor] = useState('');
  const [seats, setSeats] = useState('4');
  const [error, setError] = useState('');

  const names = (): string[] | string => {
    if (!run) return name.trim() ? [name.trim()] : 'Give the table a name, such as T5.';
    const first = Number(from);
    const last = Number(to);
    if (!Number.isInteger(first) || !Number.isInteger(last) || first < 0 || last < first) {
      return 'The run needs whole numbers, the first no bigger than the last.';
    }
    if (last - first + 1 > MAX_RUN) return `Add at most ${MAX_RUN} tables at a time.`;
    return Array.from({ length: last - first + 1 }, (_, i) => `${prefix.trim()}${first + i}`);
  };

  const submit = () => {
    const list = names();
    if (typeof list === 'string') return setError(list);
    if (list.some((n) => n.length > 100))
      return setError('A table name is at most 100 characters.');
    const capacity = seatsFrom(seats);
    if (capacity === null) return setError('Seats must be a whole number from 1 to 999.');
    const used = list.filter((n) => taken.has(n));
    if (used.length > 0) {
      const removed = used.filter((n) => !taken.get(n)!.active);
      return setError(
        removed.length > 0
          ? `${removed.join(', ')} ${removed.length === 1 ? 'was' : 'were'} removed. Restore ${removed.length === 1 ? 'it' : 'them'} from Removed tables instead.`
          : `${used.join(', ')} already ${used.length === 1 ? 'exists' : 'exist'}.`
      );
    }
    onAdd(
      list.map((number) => ({
        type: 'table.create' as const,
        table_id: newTableId(),
        number,
        floor: floor.trim() || null,
        capacity
      }))
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setError('');
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <form
          className='flex flex-col gap-4'
          onSubmit={(e) => {
            e.preventDefault();
            setError('');
            submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>Add tables</DialogTitle>
            <DialogDescription>
              The POS adds them and gives each one a QR code you can print here. A POS that is
              offline adds them when it is back.
            </DialogDescription>
          </DialogHeader>
          <div className='flex gap-2'>
            <Button
              type='button'
              size='sm'
              variant={run ? 'outline' : 'secondary'}
              onClick={() => setRun(false)}
            >
              One table
            </Button>
            <Button
              type='button'
              size='sm'
              variant={run ? 'secondary' : 'outline'}
              onClick={() => setRun(true)}
            >
              A run, such as T1 to T10
            </Button>
          </div>
          {run ? (
            <div className='grid grid-cols-3 gap-3'>
              <FormField id='run-prefix' label='Starts with'>
                <Input
                  id='run-prefix'
                  maxLength={20}
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value)}
                />
              </FormField>
              <FormField id='run-from' label='From'>
                <Input
                  id='run-from'
                  inputMode='numeric'
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
              </FormField>
              <FormField id='run-to' label='To'>
                <Input
                  id='run-to'
                  inputMode='numeric'
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                />
              </FormField>
            </div>
          ) : (
            <FormField id='table-name' label='Name'>
              <Input
                id='table-name'
                autoFocus
                maxLength={100}
                value={name}
                placeholder='T5'
                onChange={(e) => setName(e.target.value)}
              />
            </FormField>
          )}
          <div className='grid grid-cols-2 gap-3'>
            <FormField id='table-floor' label='Floor' hint='Pick one or type a new floor.'>
              <FloorInput id='table-floor' value={floor} floors={floors} onChange={setFloor} />
            </FormField>
            <FormField id='table-seats' label='Seats'>
              <Input
                id='table-seats'
                inputMode='numeric'
                value={seats}
                onChange={(e) => setSeats(e.target.value)}
              />
            </FormField>
          </div>
          <Problem text={error} />
          <DialogFooter>
            <Button type='submit' disabled={saving}>
              {saving ? 'Sending…' : 'Add'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Rename a table, change its seats or move it to another floor. Only changed fields are sent. */
export function EditTableDialog({
  table,
  onClose,
  floors,
  taken,
  saving,
  onSave
}: {
  table: PortalTable | null;
  onClose: () => void;
  floors: string[];
  taken: Map<string, PortalTable>;
  saving: boolean;
  onSave: (action: TableQrAction) => void;
}) {
  const [name, setName] = useState(table?.number ?? '');
  const [floor, setFloor] = useState(table?.floor ?? '');
  const [seats, setSeats] = useState(String(table?.capacity ?? 4));
  const [error, setError] = useState('');

  const submit = () => {
    if (!table) return;
    const number = name.trim();
    if (!number) return setError('Give the table a name.');
    const other = taken.get(number);
    if (other && other.id !== table.id)
      return setError(`${number} is already used by another table.`);
    const capacity = seatsFrom(seats);
    if (capacity === null) return setError('Seats must be a whole number from 1 to 999.');
    const nextFloor = floor.trim() || null;
    const action: Extract<TableQrAction, { type: 'table.update' }> = {
      type: 'table.update',
      table_id: table.id
    };
    if (number !== table.number) action.number = number;
    if (nextFloor !== table.floor) action.floor = nextFloor;
    if (capacity !== table.capacity) action.capacity = capacity;
    if (Object.keys(action).length === 2) return onClose();
    onSave(action);
  };

  return (
    <Dialog open={!!table} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form
          className='flex flex-col gap-4'
          onSubmit={(e) => {
            e.preventDefault();
            setError('');
            submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>Edit {table?.number}</DialogTitle>
            <DialogDescription>
              A new name shows on new prints; the table&apos;s code stays the same.
            </DialogDescription>
          </DialogHeader>
          <FormField id='edit-name' label='Name'>
            <Input
              id='edit-name'
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </FormField>
          <div className='grid grid-cols-2 gap-3'>
            <FormField id='edit-floor' label='Floor'>
              <FloorInput id='edit-floor' value={floor} floors={floors} onChange={setFloor} />
            </FormField>
            <FormField id='edit-seats' label='Seats'>
              <Input
                id='edit-seats'
                inputMode='numeric'
                value={seats}
                onChange={(e) => setSeats(e.target.value)}
              />
            </FormField>
          </div>
          <Problem text={error} />
          <DialogFooter>
            <Button type='submit' disabled={saving}>
              {saving ? 'Sending…' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Rename a floor on every table on it; a name that exists merges the two floors. */
export function RenameFloorDialog({
  floor,
  onClose,
  saving,
  onSave
}: {
  floor: string | null;
  onClose: () => void;
  saving: boolean;
  onSave: (action: TableQrAction) => void;
}) {
  const [name, setName] = useState(floor ?? '');
  return (
    <Dialog open={floor !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form
          className='flex flex-col gap-4'
          onSubmit={(e) => {
            e.preventDefault();
            const to = name.trim();
            if (floor && to && to !== floor) onSave({ type: 'floor.rename', from: floor, to });
            else onClose();
          }}
        >
          <DialogHeader>
            <DialogTitle>Rename {floor}</DialogTitle>
            <DialogDescription>Every table on this floor moves to the new name.</DialogDescription>
          </DialogHeader>
          <FormField id='floor-name' label='Floor name'>
            <Input
              id='floor-name'
              autoFocus
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </FormField>
          <DialogFooter>
            <Button type='submit' disabled={saving || !name.trim()}>
              {saving ? 'Sending…' : 'Rename'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const DEFAULT_ORDERING: TableQrOrdering = {
  mode: 'order',
  pay_note: '',
  call_waiter: false,
  request_bill: false,
  counter_ordering: false,
  ask_name: false,
  ask_phone: false
};

function Toggle({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange
}: {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className='flex items-start justify-between gap-4'>
      <div>
        <Label htmlFor={id}>{label}</Label>
        {hint && <p className='text-muted-foreground text-xs'>{hint}</p>}
      </div>
      <Switch
        id={id}
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </div>
  );
}

/**
 * Outlet → Table QR → Ordering: what guests can do after scanning, and whether only seated tables
 * can order. Only owners change it. Key it by the POS snapshot so it starts from what the POS has.
 */
export function OrderingCard({
  stored,
  rules,
  canEdit,
  saving,
  onSave
}: {
  stored: TableQrOrdering | null | undefined;
  rules: TableQrRules | null | undefined;
  canEdit: boolean;
  saving: boolean;
  onSave: (actions: TableQrAction[]) => void;
}) {
  const [ordering, setOrdering] = useState<TableQrOrdering>({ ...DEFAULT_ORDERING, ...stored });
  const [onlyInUse, setOnlyInUse] = useState(rules?.only_tables_in_use ?? true);
  const set = <K extends keyof TableQrOrdering>(name: K, value: TableQrOrdering[K]) =>
    setOrdering((prev) => ({ ...prev, [name]: value }));
  const known = !!stored && !!rules;
  const off = !canEdit || saving;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Ordering</CardTitle>
        <CardDescription>
          {known
            ? 'What guests can do after they scan a code.'
            : 'Update the POS to see and change these here.'}
          {!canEdit && known && ' Only the café owner can change it.'}
        </CardDescription>
      </CardHeader>
      {known && (
        <CardContent className='flex flex-col gap-4'>
          <FormField id='ordering-mode' label='Guests can'>
            <NativeSelect
              id='ordering-mode'
              value={ordering.mode}
              disabled={off}
              onChange={(e) => set('mode', e.target.value as TableQrOrdering['mode'])}
            >
              <NativeSelectOption value='order'>Order from their phone</NativeSelectOption>
              <NativeSelectOption value='menu_only'>Only browse the menu</NativeSelectOption>
            </NativeSelect>
          </FormField>
          <Toggle
            id='only-in-use'
            label='Only tables in use can order'
            hint='A table orders once a member of staff seats the guests. Waiter calls always work.'
            checked={onlyInUse}
            disabled={off}
            onChange={setOnlyInUse}
          />
          <Toggle
            id='call-waiter'
            label='Call a waiter'
            checked={ordering.call_waiter}
            disabled={off}
            onChange={(on) => set('call_waiter', on)}
          />
          <Toggle
            id='request-bill'
            label='Ask for the bill'
            checked={ordering.request_bill}
            disabled={off}
            onChange={(on) => set('request_bill', on)}
          />
          <Toggle
            id='counter-ordering'
            label='Order from the counter code'
            hint='For takeaway; the counter code asks for the questions below.'
            checked={ordering.counter_ordering}
            disabled={off}
            onChange={(on) => set('counter_ordering', on)}
          />
          {ordering.counter_ordering && (
            <>
              <Toggle
                id='ask-name'
                label='Ask for a name'
                checked={ordering.ask_name}
                disabled={off}
                onChange={(on) => set('ask_name', on)}
              />
              <Toggle
                id='ask-phone'
                label='Ask for a phone number'
                checked={ordering.ask_phone}
                disabled={off}
                onChange={(on) => set('ask_phone', on)}
              />
            </>
          )}
          <FormField
            id='pay-note'
            label='Message at checkout'
            hint='Leave empty for the usual wording.'
          >
            <Textarea
              id='pay-note'
              maxLength={300}
              value={ordering.pay_note}
              disabled={off}
              placeholder='Pay at the counter when you leave.'
              onChange={(e) => set('pay_note', e.target.value)}
            />
          </FormField>
          {canEdit && (
            <div>
              <Button
                disabled={saving}
                onClick={() =>
                  onSave([
                    {
                      type: 'ordering',
                      ordering: { ...ordering, pay_note: ordering.pay_note.trim() }
                    },
                    { type: 'rules', only_tables_in_use: onlyInUse }
                  ])
                }
              >
                Save ordering
              </Button>
            </div>
          )}
        </CardContent>
      )}
    </Card>
  );
}
