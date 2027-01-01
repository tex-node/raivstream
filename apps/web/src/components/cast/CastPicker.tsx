'use client';

import Link from 'next/link';
import { useState, type CSSProperties } from 'react';
import { trpc } from '@/lib/trpc';
import { CastPortrait } from './CastPortrait';

/** "Choose from My cast" for one role. Choosing someone is free: their picture already exists. */
export function CastPicker({
  role,
  onPick,
  disabled,
  drawnOnly = false,
  className,
  style,
}: {
  role: string;
  onPick: (memberId: string) => void;
  disabled?: boolean;
  /** Leaves out photos of real people. */
  drawnOnly?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const library = trpc.creative.cast.library.list.useQuery(undefined, { enabled: open, retry: false, refetchInterval: 8 * 60_000 });
  const members = (library.data?.members ?? []).filter((member) => !drawnOnly || !member.isRealPerson);

  return (
    <div>
      <button type="button" aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)} className={className} style={style}>
        {open ? 'Close My cast' : 'Choose from My cast'}
      </button>
      {open && (
        <div className="mt-3 rounded-xl border border-[rgba(233,233,237,0.14)] p-3">
          {library.isLoading && <p className="text-sm text-[var(--noc-t4)]">Loading…</p>}
          {library.error && <p role="alert" className="text-sm text-[#e35d5d]">{library.error.message}</p>}
          {library.data && members.length === 0 && (
            <p className="text-sm text-[var(--noc-t4)]">
              Nobody to choose yet. <Link href="/cast" className="font-bold text-[var(--noc-blue)] underline">Add someone to My cast</Link>
            </p>
          )}
          <ul className="flex flex-wrap gap-3">
            {members.map((member) => (
              <li key={member.id} className="w-20">
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={`Cast ${member.name} as ${role}`}
                  onClick={() => { onPick(member.id); setOpen(false); }}
                  className="w-full text-center text-xs font-bold text-[var(--noc-t2)] disabled:opacity-50"
                >
                  <CastPortrait name={member.name} url={member.previewUrl} />
                  <span className="mt-1 block truncate">{member.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
