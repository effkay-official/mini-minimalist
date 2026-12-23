import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './lib/auth-context.jsx';
import { ToastProvider } from './components/toast.jsx';
import { AppShell } from './components/AppShell.jsx';
import { RequireAuth, RequireRole, RoleHomeRedirect } from './components/guards.jsx';
import { ROLES } from './navigation.js';

import { LoginPage } from './pages/LoginPage.jsx';
import { RegisterPage } from './pages/RegisterPage.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';
import { JobsPage } from './pages/JobsPage.jsx';
import { JobDetailPage } from './pages/JobDetailPage.jsx';
import { DispatchBoardPage } from './pages/DispatchBoardPage.jsx';
import { ComplaintsPage } from './pages/ComplaintsPage.jsx';
import { ComplaintDetailPage } from './pages/ComplaintDetailPage.jsx';
import { InvoicesPage } from './pages/InvoicesPage.jsx';
import { InvoiceDetailPage } from './pages/InvoiceDetailPage.jsx';
import { CustomersPage } from './pages/CustomersPage.jsx';
import { CustomerDetailPage } from './pages/CustomerDetailPage.jsx';
import { LocationsPage } from './pages/LocationsPage.jsx';
import { ContractsPage } from './pages/ContractsPage.jsx';
import { ActivitiesPage } from './pages/ActivitiesPage.jsx';
import { PestsPage } from './pages/PestsPage.jsx';
import { StaffPage } from './pages/StaffPage.jsx';
import { NotFoundPage } from './pages/NotFoundPage.jsx';

/**
 * Routes.
 *
 * Two nested guards do the access work: <RequireAuth> wraps everything behind a
 * session and renders the shell, and <RequireRole> wraps the handful of routes
 * that are office- or admin-only. Every one of those is also enforced server-side;
 * the guard exists so the user sees a clear message instead of a screen that
 * loads and then fails every request.
 */
export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />

            <Route element={<RequireAuth />}>
              <Route element={<AppShell />}>
                <Route index element={<RoleHomeRedirect />} />
                <Route path="dashboard" element={<DashboardPage />} />

                {/* Shared by office and technician; the API narrows the rows and
                    the page adapts its actions to the role. */}
                <Route path="jobs" element={<JobsPage />} />
                <Route path="jobs/:id" element={<JobDetailPage />} />

                <Route element={<RequireRole roles={[ROLES.ADMIN, ROLES.DISPATCHER]} />}>
                  <Route path="dispatch" element={<DispatchBoardPage />} />
                </Route>

                {/* Complaints and invoices are open to every role: a portal login
                    legitimately reads and files its own, and the service scopes it. */}
                <Route path="complaints" element={<ComplaintsPage />} />
                <Route path="complaints/:id" element={<ComplaintDetailPage />} />
                <Route path="invoices" element={<InvoicesPage />} />
                <Route path="invoices/:id" element={<InvoiceDetailPage />} />
                <Route path="customers/:id" element={<CustomerDetailPage />} />

                {/* Locations: office sees all sites; customer sees their own (API-scoped). */}
                <Route
                  element={<RequireRole roles={[ROLES.ADMIN, ROLES.DISPATCHER, ROLES.CUSTOMER]} />}
                >
                  <Route path="locations" element={<LocationsPage />} />
                </Route>

                <Route element={<RequireRole roles={[ROLES.ADMIN, ROLES.DISPATCHER]} />}>
                  <Route path="customers" element={<CustomersPage />} />
                  <Route path="contracts" element={<ContractsPage />} />
                  <Route path="activities" element={<ActivitiesPage />} />
                  <Route path="pests" element={<PestsPage />} />
                </Route>

                <Route element={<RequireRole roles={[ROLES.ADMIN]} />}>
                  <Route path="staff" element={<StaffPage />} />
                </Route>

                <Route path="*" element={<NotFoundPage />} />
              </Route>
            </Route>
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
