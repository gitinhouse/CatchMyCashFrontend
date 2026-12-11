'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Cpu,
  FileStack,
  FlaskConical,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Menu,
  ShieldCheck,
  Stamp,
  Users,
  X,
} from 'lucide-react';
import {
  ADMIN_SESSION_ENDED,
  adminFetch,
  endAdminSession,
  getAdminSession,
  isAdminSession,
  signOutAdmin,
} from '../_lib/api';
import { useAdminSessionKeeper } from '../_lib/useAdminSessionKeeper';
import { isSessionExpired, renewStoredSession, sessionAccountId } from '../../lib/session';
import { useSearchStore } from '../../store/searchStore';
import { initials } from '../_lib/format';
import { Skeleton, StatsSkeleton } from './ui';

const NAV = [
  { href: '/admin', label: 'Dashboard', icon: LayoutDashboard, exact: true },
  { href: '/admin/attention', label: 'Action Queue', icon: AlertTriangle, badge: 'attention' },
  { href: '/admin/cases', label: 'Claims', icon: FolderKanban },
  { href: '/admin/users', label: 'Users', icon: Users },
  { href: '/admin/documents', label: 'Documents', icon: FileStack },
  { href: '/admin/notary', label: 'Notary', icon: Stamp },
  { href: '/admin/resources', label: 'Resources', icon: BookOpen },
  { href: '/admin/automation', label: 'Automation', icon: Cpu },
  { href: '/admin/test-submissions', label: 'Test Submissions', icon: FlaskConical },
  { href: '/admin/activity', label: 'Audit Log', icon: Activity },
];

const ENDED_TITLES = {
  expired: 'Your session has expired',
  invalid: 'Your sign-in is no longer valid',
  signed_out: 'You have been signed out',
  not_admin: 'Admin access required',
};

function NavLink({ item, active, badgeCount, onNavigate }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
        active
          ? 'bg-[#FCE9E7] text-[#E1261C]'
          : 'text-[#4A4A4A] hover:bg-[#F0EEEB] hover:text-[#0A0A0A]'
      }`}
    >
      <Icon className="w-4 h-4 shrink-0" />
      <span className="flex-1">{item.label}</span>
      {item.badge === 'attention' && badgeCount > 0 && (
        <span className="min-w-[20px] px-1.5 py-0.5 rounded-full bg-[#E1261C] text-white text-[10px] font-bold text-center">
          {badgeCount > 99 ? '99+' : badgeCount}
        </span>
      )}
    </Link>
  );
}

export default function AdminShell({ children }) {
  const router = useRouter();
  const pathname = usePathname();
  const [session, setSession] = useState(null);
  const [authState, setAuthState] = useState('checking'); // checking | ok | denied
  // Why the sign-in ended, while the page is on its way to sign in.
  const [endedReason, setEndedReason] = useState(null);
  const [attentionCount, setAttentionCount] = useState(0);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { resetAll } = useSearchStore();

  useEffect(() => {
    const onEnded = (event) => setEndedReason(event.detail?.reason || 'expired');
    window.addEventListener(ADMIN_SESSION_ENDED, onEnded);
    return () => window.removeEventListener(ADMIN_SESSION_ENDED, onEnded);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const stored = getAdminSession();
      if (!stored) {
        setAuthState('denied');
        router.replace(`/userLogin?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
        return;
      }
      if (!isAdminSession(stored)) {
        setAuthState('denied');
        router.replace('/');
        return;
      }

      let current = stored;
      // Ran out while the console was closed: renew it before any panel asks
      // the API. Only a refused renewal signs the admin out; with the server
      // out of reach the console opens and its panels say so.
      if (isSessionExpired(stored)) {
        const result = await renewStoredSession(stored.token);
        if (cancelled) return;
        if (result.ok) {
          current = result.session;
        } else if (result.final) {
          endAdminSession(result.reason);
          return;
        }
      }
      setSession(current);
      setAuthState('ok');
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  useAdminSessionKeeper(authState === 'ok' ? sessionAccountId(session) : '');

  // Keep the action-queue badge fresh without re-fetching on every navigation.
  const refreshAttention = useCallback(async () => {
    try {
      const data = await adminFetch('/api/admin/cases?needs_attention=true&limit=1');
      setAttentionCount(data?.total || 0);
    } catch {
      /* badge is advisory only */
    }
  }, []);

  useEffect(() => {
    if (authState !== 'ok') return undefined;
    refreshAttention();
    const timer = setInterval(refreshAttention, 60_000);
    return () => clearInterval(timer);
  }, [authState, refreshAttention]);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  const handleLogout = () => {
    resetAll();
    signOutAdmin();
  };

  const activeHref = useMemo(() => {
    const match = NAV.filter((item) =>
      item.exact ? pathname === item.href : pathname.startsWith(item.href),
    ).sort((a, b) => b.href.length - a.href.length)[0];
    return match?.href || null;
  }, [pathname]);

  if (endedReason || authState === 'denied') {
    return (
      <div className="min-h-screen bg-[#F7F5F2] flex items-center justify-center px-6">
        <div className="text-center" role="status">
          <ShieldCheck className="w-8 h-8 text-[#E1261C] mx-auto mb-3" />
          <p className="text-sm font-semibold text-[#0A0A0A]">
            {ENDED_TITLES[endedReason] || 'Admin access required'}
          </p>
          <p className="text-xs text-[#888888] mt-1">
            {endedReason ? 'Taking you to sign in…' : 'Redirecting…'}
          </p>
        </div>
      </div>
    );
  }

  if (authState === 'checking') {
    return <ShellSkeleton />;
  }

  const email = session?.user?.email || 'Admin';

  const sidebar = (
    <div className="flex flex-col h-full">
      <div className="px-5 py-5 border-b border-[#E8E6E3]">
        <Link href="/admin" className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#E1261C] flex items-center justify-center">
            <BarChart3 className="w-4 h-4 text-white" />
          </div>
          <div className="leading-tight">
            <p className="text-sm font-bold text-[#0A0A0A]">CatchMyCash</p>
            <p className="text-[10px] uppercase tracking-widest text-[#888888] font-semibold">
              Admin Console
            </p>
          </div>
        </Link>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {NAV.map((item) => (
          <NavLink
            key={item.href}
            item={item}
            active={activeHref === item.href}
            badgeCount={attentionCount}
            onNavigate={() => setMobileOpen(false)}
          />
        ))}
      </nav>

      <div className="px-3 py-4 border-t border-[#E8E6E3]">
        <div className="flex items-center gap-3 px-2 py-2">
          <div className="w-8 h-8 rounded-full bg-[#0A0A0A] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
            {initials(email)}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-[#0A0A0A] truncate">{email}</p>
            <p className="text-[10px] text-[#888888]">Administrator</p>
          </div>
        </div>
        <button
          onClick={handleLogout}
          className="mt-1 w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-[#4A4A4A] hover:bg-[#FCE9E7] hover:text-[#E1261C] transition-colors"
        >
          <LogOut className="w-4 h-4" />
          Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div
      className="min-h-screen bg-[#F7F5F2]"
      style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
    >
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex fixed inset-y-0 left-0 w-60 bg-white border-r border-[#E8E6E3] flex-col z-40">
        {sidebar}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-64 bg-white border-r border-[#E8E6E3] flex flex-col">
            <button
              onClick={() => setMobileOpen(false)}
              className="absolute top-4 right-4 text-[#888888] hover:text-[#E1261C]"
              aria-label="Close navigation"
            >
              <X className="w-5 h-5" />
            </button>
            {sidebar}
          </aside>
        </div>
      )}

      <div className="lg:pl-60">
        <header className="lg:hidden sticky top-0 z-30 bg-white border-b border-[#E8E6E3] px-4 py-3 flex items-center gap-3">
          <button
            onClick={() => setMobileOpen(true)}
            className="text-[#4A4A4A] hover:text-[#E1261C]"
            aria-label="Open navigation"
          >
            <Menu className="w-5 h-5" />
          </button>
          <span className="text-sm font-bold text-[#0A0A0A]">Admin Console</span>
          {attentionCount > 0 && (
            <span className="ml-auto px-2 py-0.5 rounded-full bg-[#FCE9E7] text-[#E1261C] text-[11px] font-bold">
              {attentionCount} to review
            </span>
          )}
        </header>

        <main className="px-4 sm:px-6 lg:px-8 py-6 lg:py-8 max-w-[1500px] mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}

/** Page-level heading used by every admin route. */
export function PageHeader({ title, description, actions, breadcrumb }) {
  return (
    <div className="mb-6">
      {breadcrumb && <div className="mb-2">{breadcrumb}</div>}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1
            className="text-2xl font-bold text-[#0A0A0A] tracking-tight"
            style={{ fontFamily: "'Fraunces', Georgia, serif" }}
          >
            {title}
          </h1>
          {description && (
            <p className="text-sm text-[#888888] mt-1">{description}</p>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

/**
 * The console itself, before we know who is looking at it.
 *
 * Drawn in the shape of the real shell — sidebar, header, content — so the
 * layout does not jump once the session check comes back, and so the wait
 * looks like the page arriving rather than the page being broken.
 */
function ShellSkeleton() {
  return (
    <div
      className="min-h-screen bg-[#F7F5F2]"
      style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
      role="status"
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">Loading the admin console…</span>

      <aside className="hidden lg:flex fixed inset-y-0 left-0 w-60 bg-white border-r border-[#E8E6E3] flex-col z-40">
        <div className="px-5 py-5 border-b border-[#E8E6E3] flex items-center gap-2.5">
          <Skeleton width={32} height={32} rounded={8} />
          <div className="flex-1 space-y-1.5">
            <Skeleton width="70%" height={11} />
            <Skeleton width="45%" height={8} />
          </div>
        </div>
        <div className="flex-1 px-3 py-4 space-y-2">
          {Array.from({ length: NAV.length }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 px-3 py-2">
              <Skeleton width={16} height={16} rounded={4} />
              <Skeleton width={`${55 + ((i * 7) % 30)}%`} height={10} />
            </div>
          ))}
        </div>
        <div className="px-3 py-4 border-t border-[#E8E6E3] flex items-center gap-3">
          <Skeleton width={32} height={32} rounded={999} />
          <div className="flex-1 space-y-1.5">
            <Skeleton width="80%" height={10} />
            <Skeleton width="50%" height={8} />
          </div>
        </div>
      </aside>

      <div className="lg:pl-60">
        <header className="bg-white border-b border-[#E8E6E3] px-5 py-4 flex items-center justify-between">
          <Skeleton width={180} height={16} />
          <Skeleton width={96} height={32} rounded={8} />
        </header>
        <main className="p-5 sm:p-6 space-y-6">
          <div className="space-y-2">
            <Skeleton width={220} height={22} />
            <Skeleton width={320} height={10} />
          </div>
          <StatsSkeleton count={4} label="Loading the admin console…" />
        </main>
      </div>
    </div>
  );
}
