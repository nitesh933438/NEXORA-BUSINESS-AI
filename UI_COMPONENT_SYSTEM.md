# NEXORA BUSINESS AI — UNIVERSAL RESPONSIVE COMPONENT SYSTEM (`Phase UI-3`)

## 1. Component Inventory

All reusable, accessible, theme-aware UI components are organized under `src/components/ui/` with pure deterministic state/layout helpers in `src/lib/uiComponents.ts`:

| Module | Exported Components / Helpers | Purpose |
| :--- | :--- | :--- |
| `src/components/ui/Button.tsx` | `Button` | 6 variants (`primary`, `secondary`, `outline`, `ghost`, `danger`, `icon`), 3 sizes (`sm`, `md`, `lg`), loading spinner, disabled state, and `>=44×44px` mobile touch target enforcement. |
| `src/components/ui/FormControls.tsx` | `Input`, `Textarea`, `Select`, `Checkbox`, `Radio`, `Switch` | Accessible form fields with deterministic label/input/description/error IDs, `aria-invalid`, `aria-required`, `aria-describedby`, tabular monospace option, and responsive full-width sizing. |
| `src/components/ui/Card.tsx` | `Card`, `CardHeader`, `KpiCard`, `StatusBadge` | Consistent surface cards (`nx-surface`), responsive headers, tabular metric cards (`font-mono tabular-nums`), and semantic status badges (`success`, `warning`, `error`, `info`, `neutral`). |
| `src/components/ui/Table.tsx` | `ResponsiveTable`, `TableContainer`, `TablePagination` | Horizontally scrollable table wrappers (`overflow-x-auto`) that never silently hide business columns, with built-in loading, error, and empty states plus bounded pagination. |
| `src/components/ui/Modal.tsx` | `Modal` | Accessible dialog (`role="dialog"`, `aria-modal="true"`, `aria-labelledby`) portaled via `overlayManager` with `Escape` key dismissal, topmost-overlay guarded autofocus (`isTopmostOverlay`), `Tab`/`Shift+Tab` focus trap, focus restoration, `lockBodyScroll()`, `max-h-[90vh]` scrollable body, and `44×44px` close button. |
| `src/components/ui/Tabs.tsx` | `Tabs` | WAI-ARIA `role="tablist"` / `role="tab"` navigation with `ArrowLeft`, `ArrowRight`, `Home`, and `End` keyboard navigation, horizontal scroll (`overflow-x-auto`) on narrow viewports, and `44px` touch targets. |
| `src/components/ui/DropdownMenu.tsx` | `DropdownMenu` | Accessible menu button (`aria-haspopup="menu"`, `aria-expanded`) with `ArrowDown`, `ArrowUp`, `Home`, `End`, and `Escape` keyboard navigation, outside-click dismissal, and viewport-safe positioning (`max-w-[calc(100vw-1.5rem)]`). |
| `src/components/ui/Feedback.tsx` | `AlertBanner`, `ToastNotification`, `SkeletonLoader`, `EmptyState`, `ErrorState`, `ConfirmDialog` | Standardized user feedback, status alerts, `document.body`-portaled `z-[100]` toast notifications isolated from `.module-enter` transform contexts, loading skeletons, empty states, error retry states, and confirmation modals. |
| `src/components/ui/index.ts` | Barrel exports | Unified entry point for importing any reusable UI primitive. |
| `src/lib/uiComponents.ts` | `resolveButtonClasses`, `resolveFormFieldAria`, `computePaginationState`, `resolveNextTabId`, `resolveNextMenuIndex`, `resolveSplitPaneVisibility`, `resolveStatusBadgeClasses` | Pure, unit-tested logic for component classes, ARIA wiring, pagination math, keyboard navigation, and responsive split-pane visibility. |

---

## 2. Component APIs & Usage

### `Button`
```tsx
import { Button } from './ui/index.ts';

<Button variant="primary" size="md" loading={submitting} leftIcon={<Plus className="w-4 h-4" />} onClick={handleAction}>
  Create Record
</Button>
```

### `Input`, `Select`, `Textarea`, `Checkbox`, `Radio`, `Switch`
```tsx
import { Input, Select, Switch } from './ui/index.ts';

<Input
  label="Organization Name"
  required
  value={name}
  onChange={(e) => setName(e.target.value)}
  description="Displayed across invoices and workspace headers"
  error={validationError}
/>
```

### `ResponsiveTable`, `TableContainer`, `TablePagination`
```tsx
import { ResponsiveTable, TablePagination } from './ui/index.ts';

<ResponsiveTable
  columns={columns}
  data={rows}
  rowKey={(row) => row.id}
  loading={loading}
  error={error}
  emptyTitle="No invoices found"
/>
<TablePagination
  totalItems={totalCount}
  currentPage={page}
  pageSize={10}
  onPageChange={setPage}
/>
```

### `Modal` & `ConfirmDialog`
```tsx
import { Modal, Button } from './ui/index.ts';

<Modal isOpen={isOpen} onClose={onClose} title="Create Workspace" size="md">
  {/* Modal form content */}
</Modal>
```

### `Tabs`
```tsx
import { Tabs } from './ui/index.ts';

<Tabs
  activeTab={activeTab}
  onChange={setActiveTab}
  ariaLabel="Module sections"
  tabs={[
    { id: 'inbox', label: 'Unified Inbox', badge: 12 },
    { id: 'templates', label: 'Message Templates' },
    { id: 'config', label: 'API Configuration' },
  ]}
/>
```

---

## 3. Theme Behavior (Light, Dark, System)

- All components inherit the global design tokens in `src/index.css` (`.nx-page`, `.nx-surface`, `.nx-elevated`, `.nx-input`, `.nx-select`, `.nx-badge-*`) and Tailwind `dark:` variants driven by the root `html.dark` class managed by `public/theme-init.js` and `WorkspaceContext.tsx`.
- All remaining legacy `dark:bg-[#111827]` surface overrides in `InventoryPurchaseModuleView.tsx` have been standardized to `dark:bg-slate-900` so every surface across all 20 modules renders consistently in Light, Dark, and System modes.

---

## 4. Responsive Behavior Across Breakpoints (`320px` – `1920px+`)

- **Mobile (`320px–767px`)**:
  - **Master-Detail Split Panes (`AiAssistantView.tsx` & `WhatsAppModuleView.tsx`)**: Governed by `resolveSplitPaneVisibility()`. Instead of squeezing a `256px`/`320px` list sidebar beside the chat area on mobile viewports, panes render in a mutually exclusive full-width master/detail flow with `"History (N)"` / `"← Back to Chat"` and `"← List"` / `"Back to Conversations"` controls (`min-h-[44px]`).
  - **Scrollable Tab Bars (`Tabs.tsx`, `WhatsAppModuleView.tsx`, `AnalyticsModuleView.tsx`, `MarketingModuleView.tsx`, `NotificationCenterView.tsx`)**: Use `overflow-x-auto max-w-full` and `whitespace-nowrap shrink-0` so tab bars never cause horizontal page overflow on `320px` screens.
  - **Touch Targets**: All mobile header controls in `AppShell.tsx`, mobile drawer controls, modal close buttons, tabs, and `Button` variants enforce a minimum `44×44px` touch target (`min-w-[44px] min-h-[44px]` / `min-h-[44px]`).
- **Tablet (`768px–1279px`)**:
  - Persistent compact/expandable sidebar rail in `AppShell.tsx`.
  - Side-by-side split-pane layout (`md:flex-row`) restored in `AiAssistantView.tsx` (`md:w-64`) and `WhatsAppModuleView.tsx` (`md:w-72`).
- **Desktop & Ultra-Wide (`1280px–1920px+`)**:
  - Full expanded navigation sidebar (`w-68`), multi-column KPI strips, and centered `max-w-7xl` content container.

---

## 5. Accessibility Behavior

- **Focus Ring Visibility**: Un-layered `:focus-visible` rule in `src/index.css` guarantees a high-contrast `2px solid` violet focus outline on all interactive elements in both Light and Dark themes.
- **Modals & Drawers**: Implement `role="dialog"`, `aria-modal="true"`, `Escape` key dismissal, `Tab`/`Shift+Tab` focus trapping (`handleDialogKeyDown`), focus restoration on close, and background scroll locking (`lockBodyScroll`).
- **Form Controls**: Automatically wire `<label htmlFor>`, `aria-invalid`, `aria-required`, and `aria-describedby` pointing to description and `role="alert"` error message elements.
- **Tabs & Menus**: Support `ArrowLeft`/`ArrowRight`/`Home`/`End` (`Tabs`) and `ArrowDown`/`ArrowUp`/`Home`/`End`/`Escape` (`DropdownMenu`).

---

## 6. Testing Evidence & Known Limitations

- **Automated Test Suite (`tests/uiComponents.test.ts` + full suite)**:
  - Verifies button variants, sizes, and `44×44px` touch targets; form control ARIA attributes; table pagination math and boundary clamping; keyboard navigation for tabs and menus; and responsive split-pane state across all 11 required breakpoint widths (`320, 360, 375, 390, 430, 768, 820, 1024, 1280, 1440, 1920`).
- **Known Limitations**:
  - Responsive breakpoint behavior is verified via deterministic unit/integration tests and static CSS breakpoint inspection; physical mobile/tablet hardware testing was not claimed or performed.
  - The 3 deferred functional items from earlier phases (`FinancialsModuleView.tsx` `"Record Transaction"` modal trigger, `ReportBuilderView.tsx` delete button handler, and `NotificationCenterView.tsx` `markAllRead` backend persistence) remain intentionally untouched per phase scope rules.
