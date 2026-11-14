# NEXORA BUSINESS AI — RESPONSIVE APPLICATION SHELL ARCHITECTURE (`RESPONSIVE_LAYOUT.md`)

**Phase:** UI-2 — Responsive Application Shell  
**Status:** Implemented & Verified  
**Scope:** Application Shell (`src/components/AppShell.tsx`), Responsive Navigation & Focus Helpers (`src/lib/appShell.ts`), Command Palette (`src/components/CommandPalette.tsx`), Shell Modals (`src/components/CreateOrgModal.tsx`, `src/components/QuickRecordModal.tsx`), and Global Responsive Utilities (`src/index.css`).

---

## 1. Breakpoint Strategy & Target Viewport Matrix

The application shell is engineered around three deterministic responsive tiers (`ViewportTier`: `'mobile' | 'tablet' | 'desktop'`) evaluated by `classifyViewportWidth()` and `resolveShellLayoutForWidth()` in `src/lib/appShell.ts` and matched by Tailwind CSS media queries:

| Tier | Width Range | Target Widths Verified | Primary Navigation Pattern | Default Sidebar State |
| :--- | :--- | :--- | :--- | :--- |
| **Mobile** | `320px – 767px` (`< md`) | `320px`, `360px`, `375px`, `390px`, `430px` | Off-canvas slide-over drawer (`#nexora-mobile-drawer`) | Persistent sidebar hidden (`hidden md:flex`) |
| **Tablet** | `768px – 1279px` (`md` to `< xl`) | `768px`, `820px`, `1024px` | Persistent collapsible sidebar (`#nexora-desktop-sidebar`) | Compact rail (`w-18` / `72px`) on `768px–1023px`; expanded (`w-68` / `272px`) on `1024px–1279px`; user toggleable |
| **Desktop** | `1280px+` (`xl+`) | `1280px`, `1440px`, `1920px` | Persistent collapsible sidebar (`#nexora-desktop-sidebar`) | Expanded (`w-68` / `272px`) by default; user toggleable to compact rail (`w-18`) |

---

## 2. Desktop Behavior (`1280px+`)

- **Persistent Left Sidebar (`#nexora-desktop-sidebar`)**:
  - Expanded by default (`w-68`), displaying organization workspace switcher (`<select>` + `+` workspace creation button), categorized module navigation (`getVisibleCategoriesForRole()`), active PostgreSQL role badge (or Dev Role Simulation selector when enabled), and Sign Out control.
  - Can be collapsed by the user into a compact icon rail (`w-18`) with `title` tooltips and `aria-expanded` / `aria-controls` state attributes.
- **Sticky Top Command Bar (`<header>`)**:
  - Displays full breadcrumb context (`Organization / Category / Module`), global Command Palette search trigger (`⌘K`), 3-state Theme Selector (`Light` / `Dark` / `System`), Notification Center button with live unread count badge, Profile & Settings shortcut, and primary `+ New Record` button.
- **Content Workspace (`<main>`)**:
  - Centered `max-w-7xl w-full mx-auto min-w-0` container with `p-8` (`lg:p-8`) spacing.

---

## 3. Tablet Behavior (`768px – 1279px`)

- **Adaptive Persistent Sidebar**:
  - On narrow tablets (`768px`, `820px`), `resolveShellLayoutForWidth()` defaults the persistent sidebar to its compact icon rail (`w-18`) so the main content workspace retains `~696px–748px` of unobstructed horizontal width without crowding tables or KPI grids.
  - On wide tablets (`1024px`), the sidebar defaults to expanded (`w-68`).
  - At any tablet width, clicking the sidebar toggle button (`aria-controls="nexora-desktop-sidebar"`) explicitly expands or collapses the sidebar.
- **Responsive Top Bar**:
  - Displays workspace name and active module title, compact `⌘K` search trigger, 3-state Theme Selector (`Light` / `Dark` / `System` icon pills), Notification Center badge button, Profile & Settings button, and `+ New Record` CTA.
- **Viewport Transition Handling**:
  - Resizing a viewport from mobile (`< 768px`) to tablet/desktop (`>= 768px`) automatically closes any open mobile drawer (`setMobileMenuOpen(false)`) and restores page scroll.

---

## 4. Mobile Behavior (`320px – 767px`)

- **Zero Horizontal Overflow (`320px` Minimum Width)**:
  - Persistent sidebar is hidden (`hidden md:flex`).
  - Top bar uses compact spacing (`px-3 py-2.5 gap-2`) with `min-w-0 truncate` on the active module title and collapses secondary controls into the Mobile Navigation Drawer so `320px`, `360px`, `375px`, `390px`, and `430px` viewports never overflow horizontally.
- **Touch Target & Safe Area Compliance**:
  - Mobile menu trigger, drawer close button, organization switcher, module links, and sign-out action enforce `>= 44×44px` hit areas (`.nx-touch-target` / `min-h-[44px]`).
  - `.nx-safe-top` and `.nx-safe-bottom` apply `env(safe-area-inset-top)` and `env(safe-area-inset-bottom)` padding for notched mobile viewports.

---

## 5. Mobile Drawer Interaction & Accessibility

The mobile drawer (`#nexora-mobile-drawer`) is a controlled modal navigation surface (`role="dialog"`, `aria-modal="true"`, `aria-label="Mobile workspace navigation"`):

1. **Trigger & ARIA State**: Opened via the top-left menu button (`ref={mobileMenuTriggerRef}`, `aria-expanded={mobileMenuOpen}`, `aria-controls="nexora-mobile-drawer"`).
2. **Scroll Lock**: Opening the drawer invokes `lockBodyScroll()` (`document.body.style.overflow = 'hidden'`) and deterministically restores the prior `overflow` value when closed or unmounted.
3. **Focus Entry, Trapping & Restoration**:
   - On open, focus moves into the drawer's close button (`drawerCloseButtonRef.current?.focus()`).
   - `handleDialogKeyDown()` traps `Tab` and `Shift+Tab` focus cycling within the drawer's focusable controls.
   - Pressing `Escape` or clicking the backdrop closes the drawer and restores keyboard focus to `mobileMenuTriggerRef.current`.
4. **Auto-Close on Selection**: Selecting any module destination or switching organizations closes the drawer immediately.

---

## 6. Role-Permission & Multi-Tenant Preservation

- **Strict Role-Based Navigation Filtering (`src/lib/appShell.ts`)**:
  - `isModuleVisibleInNav()`, `getVisibleModulesForRole()`, and `getVisibleCategoriesForRole()` filter both the persistent sidebar, the mobile drawer, and the Command Palette (`src/components/CommandPalette.tsx`).
  - **Super Admin Isolation**: `'super-admin'` (`SuperAdminControlCenterView`) is strictly hidden unless `Boolean(userProfile?.isSuperAdmin) === true`. Ordinary organization `owner`, `admin`, `manager`, and `employee` users never see Super Admin navigation items.
  - **Role Enforcement**:
    - `owner` / `admin` (non-super-admin): 19 modules visible.
    - `manager`: 18 modules visible (`subscription-billing` and `super-admin` hidden).
    - `employee`: 10 operational modules visible (`quotations-invoices`, `income-expenses`, `employees-hr`, `marketing-campaigns`, `whatsapp`, `automation`, `analytics-reports`, `team`, `subscription-billing`, and `super-admin` hidden).
  - **Defense-in-Depth Content Guard**: In addition to backend RBAC middleware, `AppShell.tsx` checks `isCurrentModulePermitted` before rendering module views and routes any unauthorized `activeModule` state to `<ModuleWorkspaceView />` (which displays the RBAC access restriction screen).

---

## 7. Theme Selector Integration (`Light` / `Dark` / `System`)

- **Desktop & Tablet (`>= 640px`)**: Three-state segmented control (`Light`, `Dark`, `System`) is rendered directly in the sticky header with `aria-pressed` states.
- **Mobile (`< 768px`)**: Full three-state selector (`Light`, `Dark`, `System`) is rendered inside the Mobile Drawer footer with touch-friendly buttons, using the shared `WorkspaceContext` `theme` / `setTheme` state and pre-paint `localStorage` persistence (`nexora_theme_mode`).

---

## 8. Known Deferred Items (Out of Scope for Phase UI-2)

Per Phase UI-2 scope rules, individual internal layouts of the 20 business modules (Phase UI-3+) and the 3 previously identified module-level functional items remain deferred to their dedicated phases:
1. `src/components/modules/FinancialsModuleView.tsx` (line 63): `"Record Transaction"` button handler.
2. `src/components/ReportBuilderView.tsx` (line 118): Saved report delete button handler.
3. `src/components/modules/NotificationCenterView.tsx` (line 30): `markAllRead` backend persistence API call.
