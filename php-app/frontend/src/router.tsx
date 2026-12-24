// Route table (replaces the Next.js app/ directory). Every data request goes
// to the PHP API, which checks the session and permissions again; the guards
// here only decide what to render.
import { lazy, Suspense, useEffect } from "react";
import { BrowserRouter, Route, Routes, useNavigate } from "react-router";
import { Toaster } from "@/components/ui/toaster";
import { ServiceWorkerRegister } from "@/components/sw-register";
import { setAuthRedirect } from "@/api/client";
import { setNavigator } from "@/shims/next-navigation";
import { RequireUser, SessionProvider } from "@/session";
import { AppLayout } from "@/layouts/AppLayout";
import { ManagementLayout } from "@/layouts/ManagementLayout";
import { Loading, NotFound } from "@/pages/page-kit";

const p = (load: () => Promise<{ default: React.ComponentType }>) => lazy(load);

// ---- public
const LoginPage = p(() => import("@/pages/auth/LoginPage"));
const ActivatePage = p(() => import("@/pages/auth/ActivatePage"));
// ---- employee area
const AccountPage = p(() => import("@/pages/auth/AccountPage"));
const PasswordPage = p(() => import("@/pages/auth/PasswordPage"));
const HomePage = p(() => import("@/pages/work/HomePage"));
const TasksPage = p(() => import("@/pages/work/TasksPage"));
const TaskNewPage = p(() => import("@/pages/work/TaskNewPage"));
const TaskPage = p(() => import("@/pages/work/TaskPage"));
const TaskEditPage = p(() => import("@/pages/work/TaskEditPage"));
const RequestsPage = p(() => import("@/pages/work/RequestsPage"));
const RequestNewPage = p(() => import("@/pages/work/RequestNewPage"));
const InboxPage = p(() => import("@/pages/work/InboxPage"));
// ---- management (SYSTEM_ADMIN)
const MgmtHome = p(() => import("@/pages/management/DashboardPage"));
const MgmtEmployees = p(() => import("@/pages/management/EmployeesPage"));
const MgmtEmployeeNew = p(() => import("@/pages/management/EmployeeNewPage"));
const MgmtEmployee = p(() => import("@/pages/management/EmployeePage"));
const MgmtPermissions = p(() => import("@/pages/management/PermissionsPage"));
const MgmtAudit = p(() => import("@/pages/management/AuditLogsPage"));
const MgmtSettings = p(() => import("@/pages/management/SettingsPage"));
const MgmtTasks = p(() => import("@/pages/management/TasksPage"));
const MgmtTimely = p(() => import("@/pages/management/TimelyPage"));
const MgmtCompliance = p(() => import("@/pages/management/CompliancePage"));
const MgmtNotifications = p(() => import("@/pages/management/notifications/CenterPage"));
const MgmtNotificationNew = p(() => import("@/pages/management/notifications/NewPage"));
const MgmtNotificationEdit = p(() => import("@/pages/management/notifications/EditPage"));
const MgmtDevices = p(() => import("@/pages/management/notifications/DevicesPage"));
const MgmtHistory = p(() => import("@/pages/management/notifications/HistoryPage"));
const MgmtRules = p(() => import("@/pages/management/notifications/RulesPage"));
const MgmtSales = p(() => import("@/pages/management/sales/SalesAnalyticsPage"));
const MgmtInvoice = p(() => import("@/pages/management/sales/InvoicePage"));

/** Lets non-component code (API client, action adapter) use client-side navigation. */
function NavBridge() {
  const nav = useNavigate();
  useEffect(() => {
    const go = (to: string, opts?: { replace?: boolean }) => nav(to, { replace: opts?.replace });
    setNavigator(go);
    setAuthRedirect((to) => nav(to, { replace: true }));
    return () => setNavigator(null);
  }, [nav]);
  return null;
}

export function App() {
  return (
    <BrowserRouter>
      <NavBridge />
      <SessionProvider>
        <Suspense fallback={<div className="mx-auto max-w-2xl px-3 pt-3"><Loading /></div>}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/activate" element={<ActivatePage />} />
            <Route element={<RequireUser />}>
              <Route element={<AppLayout />}>
                <Route index element={<HomePage />} />
                <Route path="tasks" element={<TasksPage />} />
                <Route path="tasks/new" element={<TaskNewPage />} />
                <Route path="tasks/:id" element={<TaskPage />} />
                <Route path="tasks/:id/edit" element={<TaskEditPage />} />
                <Route path="requests" element={<RequestsPage />} />
                <Route path="requests/new" element={<RequestNewPage />} />
                <Route path="notifications" element={<InboxPage />} />
                <Route path="account" element={<AccountPage />} />
                <Route path="account/password" element={<PasswordPage />} />
                <Route path="*" element={<NotFound />} />
              </Route>
              <Route path="management" element={<ManagementLayout />}>
                <Route index element={<MgmtHome />} />
                <Route path="employees" element={<MgmtEmployees />} />
                <Route path="employees/new" element={<MgmtEmployeeNew />} />
                <Route path="employees/:id" element={<MgmtEmployee />} />
                <Route path="permissions" element={<MgmtPermissions />} />
                <Route path="audit-logs" element={<MgmtAudit />} />
                <Route path="settings" element={<MgmtSettings />} />
                <Route path="tasks" element={<MgmtTasks />} />
                <Route path="timely" element={<MgmtTimely />} />
                <Route path="compliance" element={<MgmtCompliance />} />
                <Route path="notifications" element={<MgmtNotifications />} />
                <Route path="notifications/new" element={<MgmtNotificationNew />} />
                <Route path="notifications/:id/edit" element={<MgmtNotificationEdit />} />
                <Route path="notifications/devices" element={<MgmtDevices />} />
                <Route path="notifications/history" element={<MgmtHistory />} />
                <Route path="notifications/rules" element={<MgmtRules />} />
                <Route path="sales-analytics" element={<MgmtSales />} />
                <Route path="sales-analytics/invoices/:id" element={<MgmtInvoice />} />
                <Route path="*" element={<NotFound />} />
              </Route>
            </Route>
          </Routes>
        </Suspense>
        <Suspense fallback={null}>
          <Toaster />
        </Suspense>
        <ServiceWorkerRegister />
      </SessionProvider>
    </BrowserRouter>
  );
}
