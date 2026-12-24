import { Outlet, Link, NavLink } from 'react-router-dom';

export default function Layout() {
  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-20 bg-ch-cream/95 backdrop-blur-sm border-b border-ch-silver/20">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2">
            <span className="font-heading font-extrabold tracking-[0.04em] text-ch-green uppercase text-sm">
              CH Tournaments
            </span>
          </Link>
          <nav className="flex items-center gap-5 text-sm">
            <NavLink to="/" end className={({ isActive }) => isActive ? 'text-ch-orange font-medium' : 'text-ch-green/80 hover:text-ch-green transition-colors'}>
              Active
            </NavLink>
            <NavLink to="/history" className={({ isActive }) => isActive ? 'text-ch-orange font-medium' : 'text-ch-green/80 hover:text-ch-green transition-colors'}>
              History
            </NavLink>
            <NavLink to="/players" className={({ isActive }) => isActive ? 'text-ch-orange font-medium' : 'text-ch-green/80 hover:text-ch-green transition-colors'}>
              Players
            </NavLink>
            <NavLink to="/score" className={({ isActive }) => isActive ? 'bg-ch-orange text-ch-cream px-2.5 py-1 rounded-full text-xs font-medium' : 'bg-ch-green/10 hover:bg-ch-green/20 text-ch-green text-xs px-2.5 py-1 rounded-full transition-colors'}>
              Score
            </NavLink>
            <a href="https://admin.golf.caseyhunter.net" className="text-ch-green/70 hover:text-ch-green/80 text-xs border border-ch-silver/40 px-2.5 py-1 rounded-full transition-colors">
              Admin
            </a>
          </nav>
        </div>
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="bg-ch-deep text-ch-cream/60 text-xs text-center py-6 mt-12">
        CH TOURNAMENTS
      </footer>
    </div>
  );
}
