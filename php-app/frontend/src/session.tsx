// Current user for the SPA (GET /api/auth/me). The PHP API enforces every
// permission again; this only decides what to render and where to redirect.
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Navigate, Outlet, useLocation } from "react-router";
import { api, onRefresh } from "@/api/client";

export type RoleCode = "SYSTEM_ADMIN" | "MANAGER" | "EMPLOYEE";
export type User = {
  id: string;
  fullName: string;
  firstName: string | null;
  lastName: string | null;
  roles: RoleCode[];
  departmentId: string | null;
  mustChangePassword: boolean;
  isAdmin: boolean;
  isManager: boolean;
};

type Ctx = { user: User | null; loading: boolean; reload: () => Promise<void> };
const SessionContext = createContext<Ctx>({ user: null, loading: true, reload: async () => {} });

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    try {
      const r = await api<{ user: User | null }>("GET", "/api/auth/me", undefined, { noAuthRedirect: true });
      setUser(r.data.user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  // A forced password change or role change is picked up after mutations.
  useEffect(() => onRefresh(() => void reload()), [reload]);
  return <SessionContext.Provider value={{ user, loading, reload }}>{children}</SessionContext.Provider>;
}

export const useSession = () => useContext(SessionContext);

/** Signed-in area guard (requireUser). */
export function RequireUser() {
  const { user, loading } = useSession();
  const loc = useLocation();
  if (loading) return null;
  if (!user) {
    const here = loc.pathname + loc.search;
    return <Navigate to={here && here !== "/" ? `/login?next=${encodeURIComponent(here)}` : "/login"} replace />;
  }
  if (user.mustChangePassword && loc.pathname !== "/account/password") return <Navigate to="/account/password" replace />;
  return <Outlet />;
}
