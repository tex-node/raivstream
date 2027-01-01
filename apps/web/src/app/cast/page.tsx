'use client';

import Link from 'next/link';
import { useState } from 'react';
import { CastPortrait } from '@/components/cast/CastPortrait';
import { Navbar } from '@/components/layout/Navbar';
import { trpc } from '@/lib/trpc';

type Member = {
  id: string;
  name: string;
  description: string;
  isRealPerson: boolean;
  previewUrl: string | null;
  usedIn: Array<{ projectId: string; title: string; kind: 'film' | 'story'; role: string }>;
};

const card = 'rounded-2xl border border-[rgba(233,233,237,0.1)] bg-[var(--noc-card)] p-4';
const field = 'mt-1 w-full rounded-lg border border-[rgba(233,233,237,0.16)] bg-[var(--noc-page)] px-3 py-2 text-sm font-normal text-[var(--noc-t1)]';
const label = 'mt-3 block text-xs font-bold text-[var(--noc-t4)]';
const quiet = 'rounded-lg border border-[rgba(233,233,237,0.2)] px-3 py-1.5 text-xs font-bold text-[var(--noc-t2)] disabled:opacity-50';
const main = 'mt-4 rounded-lg bg-[var(--noc-blue)] px-4 py-2 text-sm font-black text-[#0B0D12] disabled:opacity-50';

function Words({ name, setName, description, setDescription }: {
  name: string;
  setName: (value: string) => void;
  description: string;
  setDescription: (value: string) => void;
}) {
  return (
    <>
      <label className={label}>
        Name
        <input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} className={field} />
      </label>
      <label className={label}>
        What they look like
        <textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={1000} rows={2} placeholder="Age, hair, build and usual clothes" className={field} />
      </label>
    </>
  );
}

function AddMyself({ consentText, members, onDone }: { consentText: string; members: Member[]; onDone: () => void }) {
  const photos = trpc.savedAvatar.list.useQuery(undefined, { retry: false, refetchInterval: 8 * 60_000 });
  const save = trpc.creative.cast.library.savePerson.useMutation({ onSuccess: onDone });
  const [photo, setPhoto] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  // Agreement belongs to one photo, so choosing another asks again.
  const [agreedTo, setAgreedTo] = useState<string | null>(null);
  const avatars = photos.data?.avatars ?? [];

  if (photos.isLoading) return <p className="text-sm text-[var(--noc-t4)]">Loading your photos…</p>;
  if (photos.error) return <p role="alert" className="text-sm text-[#e35d5d]">{photos.error.message}</p>;
  if (avatars.length === 0) {
    return (
      <p className="text-sm text-[var(--noc-t3)]">
        First save a photo of yourself. <Link href="/avatar" className="font-bold text-[var(--noc-blue)] underline">Save one on the Avatar page</Link>, then come back.
      </p>
    );
  }
  return (
    <form onSubmit={(event) => {
      event.preventDefault();
      if (photo) save.mutate({ savedAvatarId: photo, name: name.trim(), description: description.trim(), consentText });
    }}>
      <p className="text-xs font-bold text-[var(--noc-t4)]">Choose a saved photo</p>
      <ul className="mt-2 flex flex-wrap gap-3">
        {avatars.map((avatar, index) => (
          <li key={avatar.id} className="w-20">
            <button
              type="button"
              aria-label={`Use saved photo ${index + 1}`}
              aria-pressed={photo === avatar.id}
              onClick={() => setPhoto(avatar.id)}
              className={`w-full rounded-xl border-2 p-0.5 ${photo === avatar.id ? 'border-[var(--noc-blue)]' : 'border-transparent'}`}
            >
              <CastPortrait name={`${index + 1}`} url={avatar.previewUrl} />
            </button>
          </li>
        ))}
      </ul>
      <Words name={name} setName={setName} description={description} setDescription={setDescription} />
      <label className="mt-3 flex items-start gap-2 text-sm text-[var(--noc-t2)]">
        <input type="checkbox" disabled={!photo} checked={photo !== null && agreedTo === photo} onChange={(event) => setAgreedTo(event.target.checked ? photo : null)} className="mt-1" />
        <span>{consentText}</span>
      </label>
      <button type="submit" disabled={!photo || agreedTo !== photo || !name.trim() || !description.trim() || save.isPending} className={main}>
        {save.isPending ? 'Adding…' : 'Add me to My cast'}
      </button>
      {members.some((member) => member.isRealPerson) && <p className="mt-2 text-xs text-[var(--noc-t4)]">A photo that is already in My cast is not added twice.</p>}
      {save.error && <p role="alert" className="mt-2 text-sm text-[#e35d5d]">{save.error.message}</p>}
    </form>
  );
}

function MakeSomeone({ price, making, onDone }: { price: number | null; making: boolean; onDone: () => void }) {
  const make = trpc.creative.cast.library.createPerson.useMutation({ onSuccess: onDone });
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const busy = make.isPending || making;

  if (price === null) return <p className="text-sm text-[var(--noc-t3)]">New cast pictures are not available right now.</p>;
  return (
    <form onSubmit={(event) => { event.preventDefault(); make.mutate({ name: name.trim(), description: description.trim(), maxCredits: price }); }}>
      <p className="text-sm text-[var(--noc-t3)]">Describe someone who does not exist. Do not describe a real or famous person.</p>
      <Words name={name} setName={setName} description={description} setDescription={setDescription} />
      <button type="submit" disabled={busy || !name.trim() || !description.trim()} className={main}>
        {busy ? 'Making…' : `Make this person · ${price.toLocaleString()} credits`}
      </button>
      {make.error && <p role="alert" className="mt-2 text-sm text-[#e35d5d]">{make.error.message}</p>}
    </form>
  );
}

function removalWarning(member: Member): string {
  if (member.usedIn.length === 0) return `Remove ${member.name} from My cast?`;
  const places = member.usedIn.map((use) => `${use.title} (${use.role})`).join(', ');
  return `Remove ${member.name} from My cast? They are also taken out of: ${places}. Those roles will need a new picture before you make more scenes. Finished pictures and films are not changed.`;
}

function MemberCard({ member, refresh }: { member: Member; refresh: () => void }) {
  const update = trpc.creative.cast.library.update.useMutation({ onSuccess: () => { setEditing(false); refresh(); } });
  const remove = trpc.creative.cast.library.remove.useMutation({ onSuccess: refresh });
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(member.name);
  const [description, setDescription] = useState(member.description);
  const error = update.error ?? remove.error;

  return (
    <li className={`${card} flex gap-4`}>
      <div className="w-24 shrink-0 sm:w-28"><CastPortrait name={member.name} url={member.previewUrl} /></div>
      <div className="min-w-0 flex-1">
        {editing ? (
          <form onSubmit={(event) => { event.preventDefault(); update.mutate({ id: member.id, name: name.trim(), description: description.trim() }); }}>
            <Words name={name} setName={setName} description={description} setDescription={setDescription} />
            <p className="mt-2 text-xs text-[var(--noc-t4)]">Roles already cast keep the old words.</p>
            <div className="mt-3 flex gap-2">
              <button type="submit" disabled={update.isPending || !name.trim() || !description.trim()} className={quiet}>{update.isPending ? 'Saving…' : 'Save'}</button>
              <button type="button" onClick={() => setEditing(false)} className={quiet}>Cancel</button>
            </div>
          </form>
        ) : (
          <>
            <h2 className="break-words text-base font-black text-[var(--noc-t1)]">{member.name}</h2>
            {member.isRealPerson && <p className="text-xs font-bold text-[var(--noc-blue)]">Your own photo, kept private</p>}
            <p className="mt-1 break-words text-sm text-[var(--noc-t3)]">{member.description}</p>
            {member.usedIn.length === 0 ? (
              <p className="mt-2 text-xs text-[var(--noc-t4)]">Not in a film or story yet</p>
            ) : (
              <ul className="mt-2 text-xs text-[var(--noc-t4)]">
                {member.usedIn.map((use) => (
                  <li key={`${use.projectId}-${use.role}`}>
                    <Link href={use.kind === 'film' ? `/projects/${use.projectId}` : `/story-playground/${use.projectId}/characters`} className="underline">{use.title}</Link> as {use.role}
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                aria-label={`Edit ${member.name}`}
                onClick={() => { setName(member.name); setDescription(member.description); update.reset(); setEditing(true); }}
                className={quiet}
              >
                Edit
              </button>
              <button
                type="button"
                aria-label={`Remove ${member.name}`}
                disabled={remove.isPending}
                onClick={() => { if (window.confirm(removalWarning(member))) remove.mutate({ id: member.id }); }}
                className={quiet}
              >
                {remove.isPending ? 'Removing…' : 'Remove'}
              </button>
            </div>
          </>
        )}
        {error && <p role="alert" className="mt-2 text-sm text-[#e35d5d]">{error.message}</p>}
      </div>
    </li>
  );
}

export default function CastPage() {
  const utils = trpc.useUtils();
  const library = trpc.creative.cast.library.list.useQuery(undefined, {
    retry: false,
    // Photo links last 10 minutes.
    refetchInterval: (query) => ((query.state.data as { making: boolean } | undefined)?.making ? 5000 : 8 * 60_000),
  });
  const [adding, setAdding] = useState<'me' | 'new' | null>(null);
  const refresh = () => { void utils.creative.cast.invalidate(); };
  const done = () => { setAdding(null); refresh(); };
  const data = library.data;

  return (
    <div className="min-h-screen bg-[var(--noc-page)]">
      <Navbar />
      <main className="mx-auto max-w-5xl px-4 py-8">
        <h1 className="text-2xl font-black text-[var(--noc-t1)]">My cast</h1>
        <p className="mt-1 text-sm text-[var(--noc-t4)]">
          Keep a face once, then use it in any film or story. Only you can see your cast.
        </p>
        {library.isLoading && <p className="mt-6 text-sm text-[var(--noc-t4)]">Loading…</p>}
        {library.error && <p role="alert" className="mt-6 text-sm text-[#e35d5d]">{library.error.message}</p>}
        {data && (
          <>
            <div className="mt-5 flex flex-wrap gap-2">
              <button type="button" aria-expanded={adding === 'me'} onClick={() => setAdding(adding === 'me' ? null : 'me')} className={quiet}>Add myself</button>
              <button type="button" aria-expanded={adding === 'new'} onClick={() => setAdding(adding === 'new' ? null : 'new')} className={quiet}>Make a new person</button>
            </div>
            {adding && (
              <section className={`mt-4 ${card}`}>
                {adding === 'me'
                  ? <AddMyself consentText={data.consentText} members={data.members} onDone={done} />
                  : <MakeSomeone price={data.price} making={data.making} onDone={done} />}
              </section>
            )}
            {data.making && adding !== 'new' && <p role="status" className="mt-4 text-sm text-[var(--noc-t3)]">A new person is being made. They will appear here.</p>}
            {data.members.length === 0 ? (
              <p className={`mt-6 ${card} text-sm text-[var(--noc-t3)]`}>
                Nobody here yet. Add yourself, make a new person, or open a film or story and press “Save to My cast” under an approved character.
              </p>
            ) : (
              <ul className="mt-6 grid gap-4 md:grid-cols-2">
                {data.members.map((member) => <MemberCard key={member.id} member={member} refresh={refresh} />)}
              </ul>
            )}
          </>
        )}
      </main>
    </div>
  );
}
