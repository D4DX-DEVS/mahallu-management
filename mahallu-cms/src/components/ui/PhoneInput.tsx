import { InputHTMLAttributes, KeyboardEvent, forwardRef, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { RiArrowDownSLine, RiCheckLine, RiSearchLine } from 'react-icons/ri';
import { cn } from '@/utils/cn';
import { HOME_COUNTRY, PHONE_COUNTRIES, joinPhone, normalizePhone, phoneMessage, splitPhone } from '@/utils/phoneNumber';
import Field, { useFieldIds } from './Field';
import { controlClasses } from './Input';
import PickerPopover from './picker/PickerPopover';

export interface PhoneInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> {
  label?: string;
  error?: string;
  helperText?: string;
  /** The stored form (utils/phoneNumber.ts): "9876543210" for India, "+971501234567" for any other country. */
  value: string | undefined;
  onChange: (value: string) => void;
  /** Shown when the field is left with a half-typed number; by default a sentence in English. */
  invalidMessage?: string;
}

/** Listed first: India, then the Gulf countries most Mahallu members abroad live in. */
const FIRST = [HOME_COUNTRY, 'AE', 'SA', 'QA', 'KW', 'OM', 'BH'];

/** What people type for a country whose name and ISO code say something else. */
const SHORT_NAMES: Record<string, string> = { AE: 'uae', SA: 'ksa', GB: 'uk', US: 'usa' };

/** 'AE' -> the UAE flag: a flag emoji is the country's two letters as regional indicators. */
const flagOf = (iso: string) => String.fromCodePoint(...[...iso].map((letter) => letter.charCodeAt(0) + 0x1f1a5));

const NAMES = new Intl.DisplayNames(['en'], { type: 'region' });
const COUNTRIES = PHONE_COUNTRIES.map(({ iso, dial }) => ({ iso, dial, name: NAMES.of(iso) ?? iso, flag: flagOf(iso) })).sort((a, b) => {
  const rank = (iso: string) => (FIRST.includes(iso) ? FIRST.indexOf(iso) : FIRST.length);
  return rank(a.iso) - rank(b.iso) || a.name.localeCompare(b.name);
});

const search = (query: string) => {
  const text = query.trim().toLowerCase();
  const dial = text.replace(/^(\+|00)/, '');
  if (!dial) return COUNTRIES;
  if (/^\d+$/.test(dial)) return COUNTRIES.filter((c) => c.dial.startsWith(dial));
  return COUNTRIES.filter((c) => c.name.toLowerCase().includes(text) || c.iso.toLowerCase() === text || SHORT_NAMES[c.iso]?.startsWith(text));
};

/** A phone number with its country: the country's flag and calling code open a searchable list, the digits follow. */
const PhoneInput = forwardRef<HTMLInputElement, PhoneInputProps>(
  ({ label, error, helperText, required, value, onChange, onBlur, invalidMessage, id, className, disabled, placeholder, ...props }, ref) => {
    // Kept beside the value: an empty number has no country in it, and some countries share a calling code.
    const [chosen, setChosen] = useState(HOME_COUNTRY);
    const [left, setLeft] = useState(false);
    const [open, setOpen] = useState(false);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const inputRef = useRef<HTMLInputElement | null>(null);

    const { iso, national } = splitPhone(value ?? '', chosen);
    const country = COUNTRIES.find((c) => c.iso === iso)!;
    const halfTyped = left && Boolean(value) && !normalizePhone(value);
    const message = error || (halfTyped ? invalidMessage ?? phoneMessage(value) : undefined);
    const ids = useFieldIds({ id, error: message, helperText, required });

    const set = (nextIso: string, digits: string) => {
      setChosen(nextIso);
      onChange(joinPhone(nextIso, digits));
    };

    const type = (raw: string) => {
      const text = raw.trim();
      // Starting on a country code by hand: the rest of it is typed into the country search.
      if (text === '+' || text === '00') return setOpen(true);
      if (/^(\+|00)/.test(text)) {
        const pasted = splitPhone(normalizePhone(text) ?? `+${text.replace(/\D/g, '').replace(/^00/, '')}`, iso);
        return set(pasted.iso, pasted.national);
      }
      return set(iso, (iso === HOME_COUNTRY && normalizePhone(text)) || text);
    };

    const close = useCallback((refocus: boolean) => {
      setOpen(false);
      if (refocus) inputRef.current?.focus();
    }, []);

    return (
      <Field ids={ids} label={label} error={message} helperText={helperText} required={required}>
        <div className="flex">
          <button
            ref={buttonRef}
            type="button"
            disabled={disabled}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-label={`Country: ${country.name} (+${country.dial})`}
            title={country.name}
            onClick={() => setOpen((was) => !was)}
            className={cn(controlClasses, 'w-auto flex-shrink-0 items-center gap-1.5 rounded-r-none border-r-0 px-2.5 focus-visible:z-10', message && 'border-destructive')}
          >
            <span aria-hidden="true">{country.flag}</span>
            <span className="tabular-nums">+{country.dial}</span>
            <RiArrowDownSLine className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          </button>
          <input
            type="tel"
            inputMode="tel"
            ref={(node) => {
              inputRef.current = node;
              if (typeof ref === 'function') ref(node);
              else if (ref) ref.current = node;
            }}
            required={required}
            disabled={disabled}
            value={national}
            onChange={(event) => type(event.target.value)}
            onBlur={(event) => {
              setLeft(true);
              onBlur?.(event);
            }}
            placeholder={placeholder ?? (iso === HOME_COUNTRY ? '9876543210' : 'Phone number')}
            className={cn(controlClasses, 'min-w-0 flex-1 rounded-l-none', className)}
            {...ids.controlProps}
            {...props}
          />
        </div>
        <PickerPopover open={open} anchorRef={buttonRef} onClose={close} width={300} label="Choose the country">
          <CountryList
            selected={iso}
            onSelect={(picked) => {
              set(picked, national);
              close(true);
            }}
          />
        </PickerPopover>
      </Field>
    );
  }
);
PhoneInput.displayName = 'PhoneInput';

function CountryList({ selected, onSelect }: { selected: string; onSelect: (iso: string) => void }) {
  const [query, setQuery] = useState('');
  const matches = useMemo(() => search(query), [query]);
  const [active, setActive] = useState(() => Math.max(0, COUNTRIES.findIndex((c) => c.iso === selected)));
  const listId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    searchRef.current?.focus({ preventScroll: true });
  }, []);
  // Braces: newer browsers return a promise from scrollIntoView, which React would take for a clean-up.
  useEffect(() => {
    listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active, matches]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown') setActive((i) => Math.min(i + 1, matches.length - 1));
    else if (event.key === 'ArrowUp') setActive((i) => Math.max(i - 1, 0));
    else if (event.key === 'Enter') {
      if (matches[active]) onSelect(matches[active].iso);
    } else return;
    event.preventDefault();
  };

  return (
    <div>
      <div className="relative">
        <RiSearchLine className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          ref={searchRef}
          type="text"
          role="combobox"
          aria-label="Search country or code"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={matches[active] ? `${listId}-${matches[active].iso}` : undefined}
          autoComplete="off"
          placeholder="Search country or code"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className={cn(controlClasses, 'pl-9')}
        />
      </div>
      <div ref={listRef} role="listbox" id={listId} aria-label="Countries" className="mt-2 max-h-64 overflow-y-auto">
        {matches.length === 0 && <p className="px-2.5 py-6 text-center text-sm text-muted-foreground">No country matches your search</p>}
        {matches.map((c, i) => (
          <div
            key={c.iso}
            id={`${listId}-${c.iso}`}
            role="option"
            aria-selected={c.iso === selected}
            onMouseMove={() => setActive(i)}
            onClick={() => onSelect(c.iso)}
            className={cn(
              'flex h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-sm',
              i === active && 'bg-subtle',
              c.iso === selected && 'font-medium text-primary'
            )}
          >
            <span aria-hidden="true">{c.flag}</span>
            <span className="min-w-0 flex-1 truncate">{c.name}</span>
            <span className="tabular-nums text-muted-foreground">+{c.dial}</span>
            {c.iso === selected && <RiCheckLine className="h-4 w-4 flex-shrink-0" aria-hidden="true" />}
          </div>
        ))}
      </div>
    </div>
  );
}

export default PhoneInput;
