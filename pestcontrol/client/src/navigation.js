/**
 * Navigation, shaped by role.
 *
 * This is the ONE place that decides what each role sees in the sidebar, so a
 * permission change is a single edit rather than a hunt through components.
 *
 * It is presentation only. The API narrows every query by role at the service
 * layer (a customer reading /jobs sees only their own; a technician sees only
 * jobs assigned to them), so hiding a link is a courtesy, not a security control.
 * Nothing here should ever be the reason a user cannot reach data they own, or
 * the thing stopping them reaching data they do not.
 *
 * Note that TECHNICIAN points at /jobs, not a separate /my-jobs route: the list
 * endpoint already returns only that technician's jobs, and the page adapts its
 * actions to the role. A second route would be the same screen with a different
 * title and would drift from this one.
 */
export const ROLES = {
  ADMIN: 'ADMIN',
  DISPATCHER: 'DISPATCHER',
  TECHNICIAN: 'TECHNICIAN',
  CUSTOMER: 'CUSTOMER',
};

const OFFICE = [ROLES.ADMIN, ROLES.DISPATCHER];

const ALL_NAV = [
  {
    group: 'Overview',
    roles: [...OFFICE, ROLES.TECHNICIAN, ROLES.CUSTOMER],
    items: [{ to: '/dashboard', label: 'Dashboard', icon: 'dashboard' }],
  },
  {
    group: 'Field service',
    roles: OFFICE,
    items: [
      { to: '/jobs', label: 'Jobs', icon: 'jobs' },
      { to: '/dispatch', label: 'Dispatch board', icon: 'board' },
    ],
  },
  {
    group: 'My work',
    roles: [ROLES.TECHNICIAN],
    items: [{ to: '/jobs', label: 'My jobs', icon: 'jobs' }],
  },
  {
    group: 'Service quality',
    roles: [...OFFICE, ROLES.CUSTOMER],
    items: [{ to: '/complaints', label: 'Complaints', icon: 'complaints' }],
  },
  {
    group: 'Billing',
    roles: [...OFFICE, ROLES.CUSTOMER],
    items: [{ to: '/invoices', label: 'Invoices', icon: 'invoices' }],
  },
  {
    group: 'Directory',
    roles: OFFICE,
    items: [
      { to: '/customers', label: 'Customers', icon: 'customers' },
      { to: '/locations', label: 'Locations', icon: 'locations' },
    ],
  },
  {
    group: 'My sites',
    roles: [ROLES.CUSTOMER],
    items: [{ to: '/locations', label: 'My sites', icon: 'locations' }],
  },
  {
    group: 'Catalog & plans',
    roles: OFFICE,
    items: [
      { to: '/contracts', label: 'Contracts', icon: 'contracts' },
      { to: '/activities', label: 'Service catalog', icon: 'services' },
      { to: '/pests', label: 'Pest catalog', icon: 'pests' },
    ],
  },
  {
    group: 'Administration',
    roles: [ROLES.ADMIN],
    items: [{ to: '/staff', label: 'Staff', icon: 'staff' }],
  },
];

/** The sidebar groups visible to `role`. An unknown/absent role sees nothing. */
export function navForRole(role) {
  if (!role) return [];
  return ALL_NAV.filter((group) => group.roles.includes(role));
}

/** Every role lands on the dashboard, which tailors itself to the role. */
export function homePathForRole() {
  return '/dashboard';
}
