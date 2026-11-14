# Nexora Business AI — Global Design System (DESIGN_SYSTEM.md)

**Scope:** Phase UI-1 / UI-1.2 Global Design System Architecture & Token Specification  

---

## 1. Design Token Architecture

Nexora Business AI enforces a semantic design-token system implemented via CSS Custom Properties in `src/index.css` (`:root` for Light mode, `.dark` for Dark mode) on top of Tailwind CSS v4.

### A. Implemented CSS Custom Properties (`src/index.css`)

| Token Category | CSS Custom Property | Light Mode Value (`:root`) | Dark Mode Value (`.dark`) | Tailwind Equivalent |
| :--- | :--- | :--- | :--- | :--- |
| **Page Background** | `--bg-page` | `#f8fafc` (`slate-50`) | `#0B0F19` | `bg-slate-50 dark:bg-[#0B0F19]` / `.nx-page` |
| **Card / Primary Surface** | `--bg-surface` | `#ffffff` (`white`) | `#0f172a` (`slate-900`) | `bg-white dark:bg-slate-900` / `.nx-surface` |
| **Elevated / Input Surface** | `--bg-elevated` | `#f8fafc` (`slate-50`) | `#020617` (`slate-950`) | `bg-slate-50 dark:bg-slate-950` / `.nx-elevated` |
| **Muted Surface** | `--bg-muted` | `#f1f5f9` (`slate-100`) | `#1e293b` (`slate-800`) | `bg-slate-100 dark:bg-slate-800` |
| **Sidebar Surface** | `--bg-sidebar` | `#ffffff` (`white`) | `#0f172a` (`slate-900`) | `bg-white dark:bg-slate-900` / `.nx-sidebar` |
| **Sticky Header Surface** | `--bg-header` | `rgba(255, 255, 255, 0.90)` | `rgba(15, 23, 42, 0.90)` | `bg-white/90 dark:bg-slate-900/90` / `.nx-header` |
| **Primary Text** | `--text-primary` | `#0f172a` (`slate-900`) | `#f1f5f9` (`slate-100`) | `text-slate-900 dark:text-slate-100` |
| **Secondary Text** | `--text-secondary` | `#475569` (`slate-600`) | `#94a3b8` (`slate-400`) | `text-slate-600 dark:text-slate-400` |
| **Muted Text** | `--text-muted` | `#64748b` (`slate-500`) | `#64748b` (`slate-500`) | `text-slate-500` |
| **Default Border** | `--border-default` | `#e2e8f0` (`slate-200`) | `#1e293b` (`slate-800`) | `border-slate-200 dark:border-slate-800` |
| **Subtle Border** | `--border-subtle` | `#f1f5f9` (`slate-100`) | `rgba(30, 41, 59, 0.70)` | `border-slate-100 dark:border-slate-800/70` |
| **Primary Action** | `--action-primary` | `#7c3aed` (`violet-600`) | `#7c3aed` (`violet-600`) | `bg-violet-600 text-white` |
| **Primary Action Hover** | `--action-primary-hover` | `#6d28d9` (`violet-700`) | `#8b5cf6` (`violet-500`) | `hover:bg-violet-500` |
| **Secondary Action** | `--action-secondary-bg` | `#f1f5f9` (`slate-100`) | `#1e293b` (`slate-800`) | `bg-slate-100 dark:bg-slate-800` |
| **State — Success** | `--status-success-fg` / `-bg` | `#059669` / `rgba(16,185,129,0.10)` | `#34d399` / `rgba(16,185,129,0.14)` | `text-emerald-600 dark:text-emerald-400 bg-emerald-500/10` |
| **State — Warning** | `--status-warning-fg` / `-bg` | `#d97706` / `rgba(245,158,11,0.10)` | `#fbbf24` / `rgba(245,158,11,0.14)` | `text-amber-600 dark:text-amber-400 bg-amber-500/10` |
| **State — Error** | `--status-error-fg` / `-bg` | `#e11d48` / `rgba(244,63,94,0.10)` | `#fb7185` / `rgba(244,63,94,0.14)` | `text-rose-600 dark:text-rose-400 bg-rose-500/10` |
| **State — Info** | `--status-info-fg` / `-bg` | `#0284c7` / `rgba(14,165,233,0.10)` | `#38bdf8` / `rgba(14,165,233,0.14)` | `text-sky-600 dark:text-sky-400 bg-sky-500/10` |
| **Focus Ring** | `--focus-ring` | `rgba(124, 58, 237, 0.55)` | `rgba(139, 92, 246, 0.65)` | Global `:focus-visible` outline |

### B. Typography Scale
- **Display / Headers (`--font-display`):** *Plus Jakarta Sans* (Weights: 600, 700, 800)
- **Body / Sans (`--font-sans`):** *DM Sans* (Weights: 400, 500, 600)
- **Monospace / Financial (`--font-mono`):** *JetBrains Mono* (Tabular numbers enabled for financial ledgers and quantities).

### C. Spacing, Radius & Elevation Tokens
- **Spacing Unit (`--space-unit`):** `0.25rem` (4px grid system).
- **Border Radius:** `--radius-sm` (6px), `--radius-md` (8px), `--radius-lg` (12px), `--radius-xl` (16px).
- **Elevation:** `--shadow-surface` and `--shadow-elevated` adapted automatically for Light and Dark modes.

---

## 2. Theme Architecture & CSP-Safe Early Initialization

Nexora supports three user-selectable preferences (`theme`: `'light' | 'dark' | 'system'`) and exposes the active visual appearance (`resolvedTheme`: `'light' | 'dark'`).

- **Persistence (`src/lib/theme.ts` & `WorkspaceContext.tsx`):**
  - Stored in `localStorage` under `'nexora_theme_mode'`.
  - All `localStorage` reads and writes are wrapped in `try/catch`. Invalid or missing values safely normalize to `'system'`.
  - Selecting `'system'` persists `'system'` in `localStorage` (never overwriting it with the resolved `'light'` or `'dark'` appearance).
- **CSP-Safe Pre-Paint Initialization (`public/theme-init.js` & `index.html`):**
  - `index.html` loads `<script src="/theme-init.js"></script>` synchronously in `<head>` without requiring `'unsafe-inline'` in Content Security Policy.
  - Both `/theme-init.js` and `initializeDocumentTheme()` in `src/lib/theme.ts` apply the exact same resolution rules before React renders, eliminating Flash of Incorrect Theme (FOUC).
- **Three-State Theme Switcher (`src/components/AppShell.tsx`):**
  - Provides explicit segmented controls for **Light** (`Sun`), **Dark** (`Moon`), and **System** (`Monitor`) with accessible labels, tooltips, and `aria-pressed` state.

---

## 3. Component & Accessibility Guidelines
1. **Standardized Surface Tokens:** All cards, sidebars, headers, and modals across all 20 business modules use the unified surface palette (`bg-white dark:bg-slate-900` / `.nx-surface`) rather than mixed ad-hoc dark hex backgrounds (`#111827`).
2. **Select & Form Contrast:** All `<select>` controls specify `text-slate-900 dark:text-white` and inherit global `select option` background/foreground rules so native dropdown menus remain legible across Windows, Linux, and macOS in both Light and Dark modes.
3. **Scoped Press Feedback & Focus Indicators:**
   - Global `:focus-visible` outlines (`2px solid var(--focus-ring)`) apply to buttons, links, inputs, selects, textareas, and dialog controls.
   - Active press scaling (`scale(0.98)`) is scoped to compact interactive buttons and excluded from full-width navigation items (`.w-full`), tabs (`[role="tab"]`), and `[data-no-press]` elements.
4. **Dialog & Reduced Motion Compliance:** Modals include `role="dialog"` and `aria-modal="true"`, and `@media (prefers-reduced-motion: reduce)` disables non-essential motion.
