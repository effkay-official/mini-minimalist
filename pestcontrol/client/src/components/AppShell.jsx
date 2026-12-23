import { useCallback, useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth-context.jsx';
import { navForRole } from '../navigation.js';
import { initials } from '../lib/format.js';
import { Icon } from './Icon.jsx';
import { Button } from './ui.jsx';

/**
 * Application shell: sidebar, topbar, content outlet.
 *
 * Also owns the theme switch. The theme is a single `data-theme` attribute on
 * <html> and every colour in the app is a token declared twice in tokens.css, so
 * flipping the attribute restyles everything without a component knowing.
 */
const THEME_KEY = 'pc.theme';

function useTheme() {
  const [theme, setTheme] = useState(() => {
    try {
      const stored = window.localStorage.getItem(THEME_KEY);
      if (stored === 'light' || stored === 'dark') return stored;
    } catch {
      /* storage unavailable: fall through to the OS preference */
    }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* non-fatal */
    }
  }, [theme]);

  const toggle = useCallback(
    () => setTheme((current) => (current === 'dark' ? 'light' : 'dark')),
    [],
  );
  return { theme, toggle };
}

/** Longest nav path that prefixes the current location, for the topbar title. */
function usePageTitle(role) {
  const { pathname } = useLocation();
  const groups = navForRole(role);
  let best = null;
  for (const group of groups) {
    for (const item of group.items) {
      if (pathname === item.to || pathname.startsWith(`${item.to}/`)) {
        if (!best || item.to.length > best.to.length) best = item;
      }
    }
  }
  return best?.label ?? 'Pestcontrol';
}

export function AppShell() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const { theme, toggle } = useTheme();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const title = usePageTitle(user?.role);

  const groups = navForRole(user?.role);

  async function handleSignOut() {
    await signOut();
    navigate('/login', { replace: true });
  }

  return (
    <div className="app">
      {drawerOpen && (
        <button
          type="button"
          className="scrim"
          aria-label="Close navigation"
          onClick={() => setDrawerOpen(false)}
        />
      )}

      <aside className={`sidebar ${drawerOpen ? 'open' : ''}`}>
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            PC
          </span>
          <span className="brand-text">
            Pestcontrol
            <small>{user?.role ? user.role.toLowerCase() : ''} workspace</small>
          </span>
        </div>

        <nav className="nav" aria-label="Main navigation">
          {groups.map((group) => (
            <div key={group.group}>
              <div className="nav-group">{group.group}</div>
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                  // Close the drawer on navigate. Done here rather than in an
                  // effect keyed on the location, so the state change happens in
                  // the event that caused it instead of a second render pass.
                  onClick={() => setDrawerOpen(false)}
                >
                  <span className="nav-icon">
                    <Icon name={item.icon} />
                  </span>
                  {item.label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="row tight">
            <span className="brand-mark" aria-hidden="true" title={user?.name}>
              {initials(user?.name ?? user?.email)}
            </span>
            <div className="stack" style={{ gap: 0, minWidth: 0 }}>
              <span className="strong truncate">{user?.name ?? 'Signed in'}</span>
              <span className="subtle truncate" style={{ fontSize: 'var(--fs-xs)' }}>
                {user?.email}
              </span>
            </div>
          </div>
          <Button variant="ghost" size="sm" className="btn-block" onClick={handleSignOut}>
            <Icon name="logout" size={16} />
            Sign out
          </Button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <Button
            variant="ghost"
            size="sm"
            className="hide-lg-up"
            onClick={() => setDrawerOpen((open) => !open)}
            aria-label="Toggle navigation"
            aria-expanded={drawerOpen}
          >
            <Icon name="menu" size={20} />
          </Button>
          <span className="topbar-title">{title}</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={toggle}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18} />
          </Button>
        </header>

        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
