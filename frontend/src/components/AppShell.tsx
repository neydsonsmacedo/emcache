import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  ArrowLeftRight,
  Landmark,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  MessageSquare,
  Settings,
  ShieldCheck,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '../auth/AuthContext';

interface NavItem {
  to: string;
  label: string;
  description: string;
  icon: LucideIcon;
}

const NAV_ITEMS: NavItem[] = [
  {
    to: '/chat',
    label: 'Chat',
    description: 'Agente financeiro',
    icon: MessageSquare,
  },
  {
    to: '/dashboard',
    label: 'Dashboard',
    description: 'Gráficos e resumo',
    icon: LayoutDashboard,
  },
  {
    to: '/transactions',
    label: 'Transações',
    description: 'Extrato e conciliação',
    icon: ArrowLeftRight,
  },
  {
    to: '/open-finance',
    label: 'Open Finance',
    description: 'Conexões Pluggy',
    icon: Landmark,
  },
  {
    to: '/settings',
    label: 'Configurações',
    description: 'LLM e métricas',
    icon: Settings,
  },
];

function getUserInitials(name: string | null | undefined, email: string | null | undefined): string {
  const source = (name || email || 'U').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function AppShell() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const currentNav = NAV_ITEMS.find((item) => location.pathname.startsWith(item.to));

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileMenuOpen]);

  async function handleLogout() {
    if (loggingOut) {
      return;
    }
    setLoggingOut(true);
    try {
      await logout();
    } finally {
      setLoggingOut(false);
    }
  }

  const displayName = user?.name || user?.email || 'Usuário autenticado';
  const telegramIdentity = user?.identities?.find((i) => i.channel === 'telegram');
  const secondaryLabel =
    user?.name && user?.email
      ? user.email
      : telegramIdentity?.username
        ? `@${telegramIdentity.username}`
        : user?.id
          ? `ID ${user.id.slice(0, 8)}...`
          : '';
  const initials = getUserInitials(user?.name, user?.email);

  const sidebarContent = (
    <div className="flex h-full flex-col bg-slate-900 text-slate-100">
      {/* Brand header */}
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-slate-800 px-5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div className="leading-tight">
            <span className="block text-base font-semibold tracking-tight text-white">emcache</span>
            <span className="block text-[11px] text-slate-400">Finanças pessoais</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Fechar menu"
          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Navigation */}
      <nav aria-label="Navegação principal" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={() => setMobileMenuOpen(false)}
              className={({ isActive }) =>
                [
                  'group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition',
                  isActive
                    ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-inset ring-emerald-500/30'
                    : 'text-slate-300 hover:bg-slate-800/80 hover:text-white',
                ].join(' ')
              }
            >
              {({ isActive }) => (
                <>
                  <Icon
                    className={[
                      'h-5 w-5 shrink-0 transition',
                      isActive ? 'text-emerald-400' : 'text-slate-400 group-hover:text-slate-200',
                    ].join(' ')}
                  />
                  <div className="min-w-0 flex-1">
                    <span className="block truncate">{item.label}</span>
                    <span
                      className={[
                        'block truncate text-xs font-normal',
                        isActive ? 'text-emerald-400/80' : 'text-slate-500 group-hover:text-slate-400',
                      ].join(' ')}
                    >
                      {item.description}
                    </span>
                  </div>
                </>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Authenticated user + logout */}
      <div className="shrink-0 border-t border-slate-800 p-3">
        <div className="mb-2.5 flex items-center gap-3 rounded-xl bg-slate-950/60 px-3 py-2.5 ring-1 ring-slate-800/80">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
            {initials}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-white" title={displayName}>
              {displayName}
            </p>
            {secondaryLabel && (
              <p className="truncate text-xs text-slate-400" title={secondaryLabel}>
                {secondaryLabel}
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleLogout()}
          disabled={loggingOut}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-950/40 px-3 py-2 text-sm font-medium text-slate-300 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loggingOut ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Saindo...
            </>
          ) : (
            <>
              <LogOut className="h-4 w-4" />
              Sair
            </>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen overflow-hidden bg-slate-950 text-slate-100">
      {/* Desktop fixed left sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-slate-800 lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile drawer overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Menu de navegação">
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm transition-opacity"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 flex w-72 max-w-[85vw] flex-col border-r border-slate-800 shadow-2xl shadow-black/60">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Mobile top bar */}
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-800 bg-slate-900/95 px-4 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Abrir menu"
            aria-expanded={mobileMenuOpen}
            className="rounded-lg p-2 text-slate-300 transition hover:bg-slate-800 hover:text-white"
          >
            <Menu className="h-5 w-5" />
          </button>

          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <span className="text-sm font-semibold text-white">
              {currentNav?.label ?? 'emcache'}
            </span>
          </div>

          <div className="w-9" aria-hidden="true" />
        </header>

        {/* Page outlet */}
        <main className="flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
