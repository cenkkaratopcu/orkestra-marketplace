'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';

import { api, setToken } from '../lib/api';

interface NavItem {
  href: string;
  label: string;
  icon: string;
}

const NAV: NavItem[] = [
  { href: '/', label: 'Dashboard', icon: 'M3 13h8V3H3v10Zm0 8h8v-6H3v6Zm10 0h8V11h-8v10Zm0-18v6h8V3h-8Z' },
  {
    href: '/demo-notes',
    label: 'Demo API',
    icon:
      'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Zm-1 2 5 5h-5V4ZM8 13h8v2H8v-2Zm0 4h8v2H8v-2Zm0-8h5v2H8V9Z',
  },
  { href: '/agents', label: 'Agents', icon: 'M12 2 2 7l10 5 10-5-10-5Zm0 8L2 5v6l10 5 10-5V5l-10 5Zm0 8L2 13v6l10 5 10-5v-6l-10 5Z' },
  { href: '/users', label: 'Users', icon: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 2c-3.33 0-10 1.67-10 5v3h20v-3c0-3.33-6.67-5-10-5Z' },
  { href: '/audit', label: 'Audit', icon: 'M19 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2Zm-7 14H7v-2h5v2Zm5-4H7v-2h10v2Zm0-4H7V7h10v2Z' },
];

interface SessionInfo {
  email: string;
  role: string;
}

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [me, setMe] = useState<SessionInfo | undefined>();
  const [collapsed, setCollapsed] = useState(false);

  // Login sayfasi mini layout - sidebar yok.
  const isLogin = pathname?.startsWith('/login');

  useEffect(() => {
    if (isLogin) return;
    let active = true;
    api<SessionInfo>('/auth/me')
      .then((r) => {
        if (active) setMe(r);
      })
      .catch(() => {
        if (active) router.push('/login');
      });
    return () => {
      active = false;
    };
  }, [isLogin, router, pathname]);

  const logout = () => {
    setToken(null);
    router.push('/login');
  };

  if (isLogin) {
    return <main className="login-main">{children}</main>;
  }

  return (
    <div className={`admin-shell ${collapsed ? 'collapsed' : ''}`}>
      <aside className="sidebar">
        <div className="brand">
          <div className="logo">O</div>
          {!collapsed && <span>Orkestra</span>}
        </div>
        <nav className="side-nav">
          {NAV.map((n) => {
            const active = n.href === '/' ? pathname === '/' : pathname?.startsWith(n.href);
            return (
              <Link
                key={n.href}
                href={n.href}
                className={`nav-item ${active ? 'active' : ''}`}
                title={n.label}
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d={n.icon} />
                </svg>
                {!collapsed && <span>{n.label}</span>}
              </Link>
            );
          })}
        </nav>
        <button
          type="button"
          className="collapse-toggle"
          onClick={() => setCollapsed((c) => !c)}
          title={collapsed ? 'genislet' : 'daralt'}
        >
          {collapsed ? '\u2192' : '\u2190'}
        </button>
      </aside>

      <div className="content">
        <header className="topbar">
          <div className="crumbs">
            {NAV.find((n) => (n.href === '/' ? pathname === '/' : pathname?.startsWith(n.href)))
              ?.label ?? 'Admin'}
          </div>
          <div className="user-area">
            {me ? (
              <>
                <div className="user-info">
                  <div className="email">{me.email}</div>
                  <div className="role">{me.role}</div>
                </div>
                <div className="avatar">{me.email.slice(0, 1).toUpperCase()}</div>
                <button type="button" className="ghost small" onClick={logout}>
                  Cikis
                </button>
              </>
            ) : (
              <span className="muted">yukleniyor...</span>
            )}
          </div>
        </header>
        <main className="content-main">{children}</main>
      </div>
    </div>
  );
}
