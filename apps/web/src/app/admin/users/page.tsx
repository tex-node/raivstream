'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { trpc } from '@/lib/trpc';
import { useAuth } from '@/lib/auth';
import { AdminSpinner, AdminError } from '../AdminShell';
import { paidLabel, naira, subscriptionLabel } from '@/lib/userInsights';
import { newAdjustmentId, shouldSubmitAdjustment } from '@/lib/adminAdjustmentId';

const ROLE_COLORS: Record<string, string> = {
  ADMIN:     '#ef4444',
  MODERATOR: '#f59e0b',
  CREATOR:   'var(--noc-purple)',
  VIEWER:    '#6b7280',
};

const TIER_COLORS: Record<string, string> = {
  FREE:    '#6b7280',
  VIEWER:  '#22c55e',
  CREATOR: '#f59e0b',
};

type Role = 'VIEWER' | 'CREATOR' | 'MODERATOR' | 'ADMIN';

function AdjustCreditsModal({
  userId,
  username,
  currentBalance,
  onClose,
}: {
  userId: string;
  username: string;
  currentBalance: number;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError]   = useState<string | null>(null);
  const utils = trpc.useUtils();

  const adjust = trpc.admin.adjustCredits.useMutation({
    onSuccess: () => { utils.admin.listUsers.invalidate(); utils.admin.userInsights.invalidate(); onClose(); },
    onError:   (e) => setError(e.message),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!shouldSubmitAdjustment(adjust.isPending)) return; // in-flight double-click guard
    const n = parseInt(amount, 10);
    if (isNaN(n) || n === 0) { setError('Enter a non-zero integer'); return; }
    if (!reason.trim()) { setError('Reason is required'); return; }
    // Fresh id per submit: an identical second adjustment is a new action, not a replay.
    adjust.mutate({ userId, amount: n, description: reason, idempotencyId: newAdjustmentId() });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
      <div className="w-full max-w-sm rounded-2xl border border-[var(--noc-hairline)] bg-[#0d1526] p-6">
        <h3 className="text-lg font-bold text-[var(--noc-t1)]">Adjust Credits</h3>
        <p className="mb-5 mt-1 text-sm text-[var(--noc-t4)]">
          @{username} · current balance: <span className="text-[var(--noc-purple)]">{currentBalance.toLocaleString()}</span>
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && <AdminError message={error} />}

          <div>
            <label className="mb-1.5 block text-xs uppercase tracking-wider text-[var(--noc-t4)]">
              Amount (positive = add, negative = deduct)
            </label>
            <input
              type="number"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="e.g. 500 or -100"
              className="w-full rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-2.5 text-sm text-[var(--noc-t1)] outline-none focus:border-[var(--noc-blue)]"
              required
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs uppercase tracking-wider text-[var(--noc-t4)]">Reason</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Promotional bonus"
              className="w-full rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-2.5 text-sm text-[var(--noc-t1)] outline-none focus:border-[var(--noc-blue)]"
              required
            />
          </div>

          <div className="flex gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-xl border border-[var(--noc-hairline)] py-2.5 text-sm font-medium text-[var(--noc-t3)] hover:text-[var(--noc-t1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={adjust.isPending}
              className="flex-1 rounded-xl bg-[var(--noc-blue)] py-2.5 text-sm font-semibold text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60"
            >
              {adjust.isPending ? 'Saving…' : 'Apply'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function RoleSelect({ userId, currentRole }: { userId: string; currentRole: string }) {
  const { user: me } = useAuth();
  const utils = trpc.useUtils();
  const setRole = trpc.admin.setUserRole.useMutation({
    onSuccess: () => { utils.admin.listUsers.invalidate(); utils.admin.userInsights.invalidate(); },
  });

  const roleColor = ROLE_COLORS[currentRole] ?? 'var(--noc-t4)';

  if (me?.role !== 'ADMIN') {
    return (
      <span className="rounded-full px-2 py-1 text-xs font-semibold" style={{ background: `${roleColor}22`, color: roleColor }}>
        {currentRole}
      </span>
    );
  }

  return (
    <select
      value={currentRole}
      disabled={setRole.isPending}
      // The row itself navigates to the user detail page. Without this the change fires the
      // mutation AND navigates away, so the admin never sees whether it took.
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setRole.mutate({ userId, role: e.target.value as Role })}
      className="cursor-pointer rounded-full px-2 py-1 text-xs font-semibold outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60"
      style={{ background: `${roleColor}22`, color: roleColor, border: 'none' }}
    >
      <option value="VIEWER">VIEWER</option>
      <option value="CREATOR">CREATOR</option>
      <option value="MODERATOR">MODERATOR</option>
      <option value="ADMIN">ADMIN</option>
    </select>
  );
}

/**
 * Row-level guard (2026-11-08).
 *
 * `684f380` made each row navigate to the user detail page. The Credits button and RoleSelect carry
 * their own `stopPropagation`, so each element guards itself - but a THIRD interactive element added
 * to this row would reintroduce the bug: the action fires, then the row's `router.push` unmounts it.
 *
 * This check is the durable half of the fix. It reads the event target rather than trusting every
 * future element to remember a guard, and [data-no-row-nav] gives an element an escape hatch that
 * does not require touching this function.
 */
const isInteractive = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  target.closest('button, a, select, input, textarea, [role="button"], [data-no-row-nav]') !== null;

type Filters = {
  tier?: 'FREE' | 'VIEWER' | 'CREATOR';
  paid?: 'credits' | 'subscription' | 'nothing';
  joinedFrom?: string;
  joinedTo?: string;
  minFollowers?: number;
  minLikes?: number;
  sort: 'newest' | 'oldest' | 'followers' | 'likes' | 'paid' | 'credits';
};

const FIELD = 'rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-3 py-2.5 text-sm text-[var(--noc-t1)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60';

export default function AdminUsersPage() {
  const router = useRouter();
  const { user: me } = useAuth();
  // Likes, followers, payments and the spreadsheet are for admins. Moderators keep the plain list.
  const isAdmin = me?.role === 'ADMIN';
  const [filters, setFilters] = useState<Filters>({ sort: 'newest' });
  const change = (next: Partial<Filters>) => { setFilters((now) => ({ ...now, ...next })); setPage(1); };
  const [search,          setSearch]          = useState('');
  const [role,            setRole]            = useState<Role | undefined>();
  const [page,            setPage]            = useState(1);
  const [creditModal,     setCreditModal]     = useState<{ userId: string; username: string; balance: number } | null>(null);
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const handleSearchChange = (v: string) => {
    setSearch(v);
    clearTimeout((window as any)._searchDebounce);
    (window as any)._searchDebounce = setTimeout(() => {
      setDebouncedSearch(v);
      setPage(1);
    }, 350);
  };

  const common = { search: debouncedSearch || undefined, role };
  const plain = trpc.admin.listUsers.useQuery({ ...common, page, pageSize: 25 }, { enabled: Boolean(me) && !isAdmin });
  const insights = trpc.admin.userInsights.useQuery({ ...common, ...filters, page, pageSize: 25 }, { enabled: isAdmin });
  const { isLoading, error } = isAdmin ? insights : plain;
  const data = isAdmin ? insights.data : plain.data && {
    ...plain.data,
    users: plain.data.users.map((u) => ({ ...u, videos: u._count.videos })),
  };
  const columns = isAdmin ? 10 : 7;

  const download = trpc.admin.exportUserInsights.useMutation({
    onSuccess: ({ csv }) => {
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `raivstream-users-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  });

  return (
    <div className="space-y-6 p-8">
      {creditModal && (
        <AdjustCreditsModal
          userId={creditModal.userId}
          username={creditModal.username}
          currentBalance={creditModal.balance}
          onClose={() => setCreditModal(null)}
        />
      )}

      <div>
        <h1 className="text-2xl font-bold text-[var(--noc-t1)]">Users</h1>
        <p className="mt-1 text-sm text-[var(--noc-t4)]">Manage accounts, roles, and credit balances</p>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <input
          type="text"
          value={search}
          onChange={(e) => handleSearchChange(e.target.value)}
          placeholder="Search email / username…"
          className="w-72 rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-2.5 text-sm text-[var(--noc-t1)] placeholder:text-[var(--noc-t5)] outline-none focus:border-[var(--noc-blue)]"
        />
        <select
          value={role ?? ''}
          onChange={(e) => { setRole((e.target.value as Role) || undefined); setPage(1); }}
          className="rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-3 py-2.5 text-sm text-[var(--noc-t1)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60"
        >
          <option value="">All roles</option>
          <option value="VIEWER">Viewer</option>
          <option value="CREATOR">Creator</option>
          <option value="MODERATOR">Moderator</option>
          <option value="ADMIN">Admin</option>
        </select>
        {isAdmin && (
          <>
            <select aria-label="Plan" value={filters.tier ?? ''} onChange={(e) => change({ tier: (e.target.value as Filters['tier']) || undefined })} className={FIELD}>
              <option value="">All plans</option>
              <option value="FREE">Free</option>
              <option value="VIEWER">Viewer</option>
              <option value="CREATOR">Creator</option>
            </select>
            <select aria-label="Payments" value={filters.paid ?? ''} onChange={(e) => change({ paid: (e.target.value as Filters['paid']) || undefined })} className={FIELD}>
              <option value="">Paid or not</option>
              <option value="credits">Bought credits</option>
              <option value="subscription">Ever subscribed</option>
              <option value="nothing">Never paid</option>
            </select>
            <select aria-label="Order" value={filters.sort} onChange={(e) => change({ sort: e.target.value as Filters['sort'] })} className={FIELD}>
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="followers">Most followers</option>
              <option value="likes">Most likes</option>
              <option value="paid">Paid the most</option>
              <option value="credits">Most credits left</option>
            </select>
            <label className="flex items-center gap-2 text-xs text-[var(--noc-t4)]">
              Joined from
              <input type="date" value={filters.joinedFrom ?? ''} onChange={(e) => change({ joinedFrom: e.target.value || undefined })} className={`${FIELD} [color-scheme:dark]`} />
            </label>
            <label className="flex items-center gap-2 text-xs text-[var(--noc-t4)]">
              to
              <input type="date" value={filters.joinedTo ?? ''} onChange={(e) => change({ joinedTo: e.target.value || undefined })} className={`${FIELD} [color-scheme:dark]`} />
            </label>
            {([['minFollowers', 'Followers, at least'], ['minLikes', 'Likes, at least']] as const).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-xs text-[var(--noc-t4)]">
                {label}
                <input
                  type="number"
                  min={0}
                  max={1_000_000_000}
                  value={filters[key] ?? ''}
                  onChange={(e) => change({ [key]: e.target.value ? Math.min(1_000_000_000, Math.max(0, Math.trunc(Number(e.target.value)))) : undefined })}
                  className={`${FIELD} w-24`}
                />
              </label>
            ))}
          </>
        )}
      </div>

      {isAdmin && insights.data && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-[var(--noc-t2)]">
              {insights.data.total.toLocaleString()} {insights.data.total === 1 ? 'person' : 'people'}
              {' · '}{insights.data.payers.toLocaleString()} bought credits
              {' · '}{naira(insights.data.paidKobo)} paid for credits
            </p>
            <p className="mt-1 max-w-2xl text-xs text-[var(--noc-t5)]">
              Amounts use today’s pack prices. Subscription payments and money given back are not recorded here, so check your payment provider for exact totals.
              {insights.data.unpricedPurchases > 0 && ` ${insights.data.unpricedPurchases.toLocaleString()} ${insights.data.unpricedPurchases === 1 ? 'purchase matches' : 'purchases match'} no current pack and ${insights.data.unpricedPurchases === 1 ? 'is' : 'are'} left out.`}
            </p>
          </div>
          <div>
            <button
              type="button"
              disabled={download.isPending || insights.data.total === 0}
              onClick={() => download.mutate({ ...common, ...filters })}
              className="rounded-xl border border-[var(--noc-hairline)] px-4 py-2.5 text-sm font-semibold text-[var(--noc-t2)] hover:text-[var(--noc-t1)] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60"
            >
              {download.isPending ? 'Preparing…' : 'Download CSV'}
            </button>
            <p role="status" className="mt-1 text-xs text-[var(--noc-t5)]">
              {download.error
                ? download.error.message
                : download.data?.truncated
                  ? `Only the first ${download.data.count.toLocaleString()} people are in the file. Use filters to split it.`
                  : 'Contains email addresses. Keep it private.'}
            </p>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="overflow-x-auto rounded-2xl border border-[var(--noc-hairline)]">
        {isLoading || !me ? (
          <AdminSpinner />
        ) : error ? (
          <div className="px-6 py-8"><AdminError message={error.message} /></div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--noc-hairline)] bg-[var(--noc-card)]">
                <th className="px-3 py-3 text-left font-medium text-[var(--noc-t4)]">User</th>
                <th className="px-3 py-3 text-left font-medium text-[var(--noc-t4)]">Role</th>
                <th className="px-3 py-3 text-left font-medium text-[var(--noc-t4)]">Tier</th>
                <th className="px-3 py-3 text-right font-medium text-[var(--noc-t4)]">Credits</th>
                <th className="px-3 py-3 text-right font-medium text-[var(--noc-t4)]">Videos</th>
                {isAdmin && ['Followers', 'Likes', 'Paid for credits'].map((title) => (
                  <th key={title} className="whitespace-nowrap px-3 py-3 text-right font-medium text-[var(--noc-t4)]">{title}</th>
                ))}
                <th className="px-3 py-3 text-right font-medium text-[var(--noc-t4)]">Joined</th>
                <th className="px-3 py-3" />
              </tr>
            </thead>
            <tbody>
              {data?.users.map((u, i) => (
                <tr
                  key={u.id}
                  onClick={(e) => {
                    // A click that landed inside an interactive element is that element's, not the row's.
                    if (isInteractive(e.target)) return;
                    router.push(`/admin/users/${u.id}`);
                  }}
                  className={`cursor-pointer border-t border-[var(--noc-hairline)] hover:bg-[rgba(217,70,168,0.06)] ${i % 2 !== 0 ? 'bg-white/[0.01]' : ''}`}
                >
                  <td className="px-3 py-3">
                    <div className="font-medium text-[var(--noc-t1)]">{u.displayName}</div>
                    <div className="text-xs text-[var(--noc-t4)]">@{u.username} · {u.email}</div>
                  </td>
                  <td className="px-3 py-3">
                    <RoleSelect userId={u.id} currentRole={u.role} />
                  </td>
                  <td className="px-3 py-3">
                    <span className="rounded-full px-2 py-1 text-xs font-semibold"
                      style={{ background: `${TIER_COLORS[u.premiumTier]}22`, color: TIER_COLORS[u.premiumTier] }}>
                      {u.premiumTier}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-sm text-[var(--noc-purple)]">
                    {u.creditBalance.toLocaleString()}
                  </td>
                  <td className="px-3 py-3 text-right text-[var(--noc-t3)]">{u.videos}</td>
                  {'likes' in u && (
                    <>
                      <td className="px-3 py-3 text-right text-[var(--noc-t3)]">{u.followers.toLocaleString()}</td>
                      <td className="px-3 py-3 text-right text-[var(--noc-t3)]">{u.likes.toLocaleString()}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-right text-[var(--noc-t3)]">
                        {paidLabel(u)}
                        {subscriptionLabel(u) && <div className="text-xs text-[var(--noc-t5)]">{subscriptionLabel(u)}</div>}
                      </td>
                    </>
                  )}
                  <td className="px-3 py-3 text-right text-xs text-[var(--noc-t4)]">
                    {new Date(u.createdAt).toLocaleDateString()}
                  </td>
                  <td className="px-3 py-3 text-right">
                    <button
                      // The row navigates on click; without this the modal opens and is unmounted
                      // by the row's navigation, which reads as "Credits opens the user page".
                      onClick={(e) => {
                        e.stopPropagation();
                        setCreditModal({ userId: u.id, username: u.username, balance: u.creditBalance });
                      }}
                      className="rounded-lg px-3 py-1.5 text-xs font-medium transition-colors hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60"
                      style={{ background: 'rgba(178,90,217,0.12)', color: 'var(--noc-purple)' }}
                    >
                      ⚡ Credits
                    </button>
                  </td>
                </tr>
              ))}
              {data?.users.length === 0 && (
                <tr>
                  <td colSpan={columns} className="px-3 py-10 text-center text-[var(--noc-t5)]">No users found</td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      {data && data.totalPages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-[var(--noc-t4)]">{data.total.toLocaleString()} users total</span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page === 1}
              className="rounded-lg border border-[var(--noc-hairline)] px-3 py-1.5 text-[var(--noc-t3)] transition-colors hover:text-[var(--noc-t1)] disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60"
            >
              ←
            </button>
            <span className="text-[var(--noc-t3)]">Page {page} of {data.totalPages}</span>
            <button
              onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
              disabled={page === data.totalPages}
              className="rounded-lg border border-[var(--noc-hairline)] px-3 py-1.5 text-[var(--noc-t3)] transition-colors hover:text-[var(--noc-t1)] disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60"
            >
              →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
