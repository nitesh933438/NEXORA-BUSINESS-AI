import { AppSecurityError } from './validation.ts';

export const EMAIL_TEMPLATE_CATEGORIES = [
  'transactional',
  'campaign',
  'financial',
  'security',
] as const;

export type EmailTemplateCategory = (typeof EMAIL_TEMPLATE_CATEGORIES)[number];

export const MAX_EMAIL_TEMPLATE_NAME_LENGTH = 160;
export const MAX_EMAIL_TEMPLATE_SUBJECT_LENGTH = 240;
export const MAX_EMAIL_TEMPLATE_BODY_LENGTH = 100000;
export const MAX_EMAIL_TEMPLATES_PAGE_SIZE = 100;
export const DEFAULT_EMAIL_TEMPLATES_PAGE_SIZE = 20;

export interface EmailTemplateVariableSpec {
  key: string;
  label: string;
  exampleValue: string;
  isUrl?: boolean;
}

export const SUPPORTED_EMAIL_TEMPLATE_VARIABLES: readonly EmailTemplateVariableSpec[] = [
  { key: 'name', label: 'Recipient Name', exampleValue: 'Alex Morgan' },
  { key: 'customerName', label: 'Customer Name', exampleValue: 'Northwind Traders' },
  { key: 'customerEmail', label: 'Customer Email', exampleValue: 'billing@northwind.example' },
  { key: 'company', label: 'Customer Company', exampleValue: 'Northwind Corp' },
  { key: 'organizationName', label: 'Organization Name', exampleValue: 'Acme Workspace' },
  { key: 'userName', label: 'User Name', exampleValue: 'Priya Nair' },
  { key: 'userEmail', label: 'User Email', exampleValue: 'priya@acme.example' },
  { key: 'recipientEmail', label: 'Recipient Email', exampleValue: 'contact@acme.example' },
  { key: 'orderNumber', label: 'Order Number', exampleValue: 'ORD-2026-1042' },
  { key: 'invoiceNumber', label: 'Invoice Number', exampleValue: 'INV-2026-0891' },
  { key: 'quotationNumber', label: 'Quotation Number', exampleValue: 'QT-2026-0315' },
  { key: 'amount', label: 'Amount', exampleValue: '1,250.00' },
  { key: 'currency', label: 'Currency', exampleValue: 'USD' },
  { key: 'dueDate', label: 'Due Date', exampleValue: '2026-12-15' },
  { key: 'status', label: 'Status', exampleValue: 'Confirmed' },
  { key: 'date', label: 'Date', exampleValue: '2026-11-29' },
  { key: 'campaignName', label: 'Campaign Name', exampleValue: 'Q4 Renewal Outreach' },
  {
    key: 'ctaUrl',
    label: 'Action Link URL',
    exampleValue: 'https://portal.nexora.example/invoices/INV-2026-0891',
    isUrl: true,
  },
  {
    key: 'actionUrl',
    label: 'Primary CTA URL',
    exampleValue: 'https://portal.nexora.example/actions',
    isUrl: true,
  },
  {
    key: 'portalUrl',
    label: 'Workspace Portal URL',
    exampleValue: 'https://portal.nexora.example',
    isUrl: true,
  },
  {
    key: 'logoUrl',
    label: 'Brand Logo URL',
    exampleValue: 'https://cdn.nexora.example/brand-logo.png',
    isUrl: true,
  },
  {
    key: 'unsubscribeUrl',
    label: 'Unsubscribe URL',
    exampleValue: 'https://portal.nexora.example/preferences',
    isUrl: true,
  },
] as const;

const SUPPORTED_VARIABLE_KEY_SET = new Set<string>(
  SUPPORTED_EMAIL_TEMPLATE_VARIABLES.map((v) => v.key)
);

const DEFAULT_SAMPLE_VARIABLE_MAP: Record<string, string> = Object.fromEntries(
  SUPPORTED_EMAIL_TEMPLATE_VARIABLES.map((v) => [v.key, v.exampleValue])
);

const FORBIDDEN_VARIABLE_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
]);

/**
 * Dangerous HTML elements whose tags AND inner payloads are completely dropped.
 */
const DANGEROUS_CONTAINER_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'svg',
  'math',
  'noscript',
  'template',
  'form',
  'input',
  'button',
  'select',
  'textarea',
  'option',
  'optgroup',
  'fieldset',
  'label',
  'base',
  'meta',
  'link',
  'head',
  'title',
  'audio',
  'video',
  'source',
  'track',
  'portal',
  'slot',
  'marquee',
  'blink',
  'xmp',
  'plaintext',
]);

/**
 * Strict allowlist of safe email HTML formatting/layout elements.
 */
const ALLOWED_HTML_TAGS = new Set([
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'br',
  'hr',
  'div',
  'span',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'small',
  'sub',
  'sup',
  'blockquote',
  'pre',
  'code',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'a',
  'img',
]);

const VOID_HTML_TAGS = new Set(['br', 'hr', 'img']);

const ALLOWED_GLOBAL_STYLE_PROPS = new Set([
  'color',
  'background-color',
  'font-size',
  'font-weight',
  'font-family',
  'text-align',
  'line-height',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'border',
  'border-top',
  'border-bottom',
  'border-radius',
  'width',
  'max-width',
  'display',
]);

const NAMED_ENTITY_MAP: Record<string, string> = {
  colon: ':',
  tab: '\t',
  newline: '\n',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function stripControlChars(input: string): string {
  // Preserve \t (0x09), \n (0x0A), \r (0x0D); remove NUL and all other control chars
  return input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

export function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;');
}

/**
 * Escapes raw text characters in HTML text nodes while preserving already-encoded
 * safe HTML entities so multi-pass sanitization remains idempotent without double-escaping.
 */
function escapeTextNodeSafely(input: string): string {
  return String(input)
    .replace(/&(?!(?:amp|lt|gt|quot|apos|#39|#96|#\d{1,6}|#x[0-9a-fA-F]{1,6});)/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/`/g, '&#96;');
}

function escapeAttrValueSafely(input: string): string {
  return escapeTextNodeSafely(input)
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function decodeHtmlEntitiesForInspection(input: string): string {
  let current = input;
  for (let pass = 0; pass < 3; pass++) {
    const next = current
      .replace(/&#x([0-9a-fA-F]+);?/g, (_m, hex) => {
        const code = Number.parseInt(hex, 16);
        if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return '';
        try {
          return String.fromCodePoint(code);
        } catch {
          return '';
        }
      })
      .replace(/&#(\d+);?/g, (_m, dec) => {
        const code = Number.parseInt(dec, 10);
        if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return '';
        try {
          return String.fromCodePoint(code);
        } catch {
          return '';
        }
      })
      .replace(/&([a-zA-Z]+);/g, (full, name: string) => {
        return NAMED_ENTITY_MAP[name.toLowerCase()] ?? full;
      });
    if (next === current) break;
    current = next;
  }
  return current;
}

export function sanitizeEmailTemplateText(value: unknown, maxLength = 240): string {
  if (typeof value !== 'string') return '';
  let clean = stripControlChars(value);
  // Strip any HTML-like tags from plain text fields (name, subject)
  clean = clean.replace(/<[^>]*>/g, '');
  clean = clean.replace(/[\r\n]+/g, ' ').trim();
  return clean.slice(0, maxLength);
}

export function isValidEmailTemplateCategory(value: unknown): value is EmailTemplateCategory {
  return (
    typeof value === 'string' &&
    (EMAIL_TEMPLATE_CATEGORIES as readonly string[]).includes(value.trim().toLowerCase())
  );
}

export function normalizeEmailTemplateCategory(value: unknown): EmailTemplateCategory {
  if (value === undefined || value === null || value === '') {
    return 'transactional';
  }
  if (typeof value !== 'string') {
    throw new AppSecurityError(
      400,
      'INVALID_TEMPLATE_CATEGORY',
      `Invalid template category. Allowed categories: ${EMAIL_TEMPLATE_CATEGORIES.join(', ')}.`
    );
  }
  const normalized = value.trim().toLowerCase();
  if (!(EMAIL_TEMPLATE_CATEGORIES as readonly string[]).includes(normalized)) {
    throw new AppSecurityError(
      400,
      'INVALID_TEMPLATE_CATEGORY',
      `Invalid template category '${normalized}'. Allowed categories: ${EMAIL_TEMPLATE_CATEGORIES.join(', ')}.`
    );
  }
  return normalized as EmailTemplateCategory;
}

const SINGLE_PLACEHOLDER_REGEX = /^\{\{\s*([a-zA-Z][a-zA-Z0-9_]{0,48})\s*\}\}$/;

export function sanitizeEmailUrl(
  rawUrl: string,
  context: 'href' | 'src',
  options: { allowVariables?: boolean } = {}
): string | null {
  const trimmed = stripControlChars(rawUrl).trim();
  if (!trimmed) return null;

  if (options.allowVariables) {
    const varMatch = trimmed.match(SINGLE_PLACEHOLDER_REGEX);
    if (varMatch) {
      const key = varMatch[1];
      if (!FORBIDDEN_VARIABLE_KEYS.has(key) && SUPPORTED_VARIABLE_KEY_SET.has(key)) {
        return `{{${key}}}`;
      }
      return null;
    }
  }

  // Canonicalize entities and strip invisible whitespace/control characters before scheme check
  const decoded = stripControlChars(decodeHtmlEntitiesForInspection(trimmed)).trim();
  const compactForScheme = decoded.replace(/[\s\u0000-\u0020\u007f]+/g, '').toLowerCase();

  // Explicitly block dangerous schemes & protocol-relative URLs
  if (
    compactForScheme.startsWith('javascript:') ||
    compactForScheme.startsWith('vbscript:') ||
    compactForScheme.startsWith('data:') ||
    compactForScheme.startsWith('file:') ||
    compactForScheme.startsWith('blob:') ||
    compactForScheme.startsWith('filesystem:') ||
    compactForScheme.startsWith('about:') ||
    compactForScheme.startsWith('//')
  ) {
    return null;
  }

  // Reject any embedded quotes, angle brackets, or backslashes inside URLs
  if (/[<>"'`\\]/.test(decoded)) {
    return null;
  }

  if (context === 'href') {
    if (compactForScheme.startsWith('#')) {
      return /^#[a-zA-Z0-9_-]{1,64}$/.test(decoded) ? decoded : null;
    }
    if (compactForScheme.startsWith('mailto:')) {
      const afterMailto = decoded.slice(decoded.toLowerCase().indexOf('mailto:') + 7);
      if (/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(afterMailto)) {
        return `mailto:${afterMailto}`;
      }
      if (options.allowVariables && SINGLE_PLACEHOLDER_REGEX.test(afterMailto)) {
        const key = afterMailto.match(SINGLE_PLACEHOLDER_REGEX)![1];
        if (SUPPORTED_VARIABLE_KEY_SET.has(key)) {
          return `mailto:{{${key}}}`;
        }
      }
      return null;
    }
  }

  // Must start with explicit https:// or http://
  if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(decoded)) {
    return null;
  }

  // Also ensure any {{...}} embedded in URL path/query is valid when variables allowed
  if (decoded.includes('{{') || decoded.includes('}}')) {
    if (!options.allowVariables) return null;
    const strippedPlaceholders = decoded.replace(/\{\{\s*([a-zA-Z][a-zA-Z0-9_]{0,48})\s*\}\}/g, (_m, k) =>
      SUPPORTED_VARIABLE_KEY_SET.has(k) ? 'safe' : 'INVALID'
    );
    if (strippedPlaceholders.includes('INVALID') || strippedPlaceholders.includes('{{') || strippedPlaceholders.includes('}}')) {
      return null;
    }
  }

  return decoded;
}

export function sanitizeEmailInlineStyle(rawStyle: string): string | null {
  const decoded = stripControlChars(decodeHtmlEntitiesForInspection(rawStyle));
  const declarations = decoded.split(';');
  const safeParts: string[] = [];

  for (const decl of declarations) {
    const colonIdx = decl.indexOf(':');
    if (colonIdx <= 0) continue;
    const prop = decl.slice(0, colonIdx).trim().toLowerCase();
    const val = decl.slice(colonIdx + 1).trim();
    if (!ALLOWED_GLOBAL_STYLE_PROPS.has(prop)) continue;
    if (!val || val.length > 120) continue;

    const lowerVal = val.replace(/\s+/g, '').toLowerCase();
    if (
      lowerVal.includes('url(') ||
      lowerVal.includes('expression') ||
      lowerVal.includes('javascript') ||
      lowerVal.includes('vbscript') ||
      lowerVal.includes('data:') ||
      lowerVal.includes('@import') ||
      lowerVal.includes('-moz-binding') ||
      lowerVal.includes('behavior') ||
      lowerVal.includes('/*') ||
      lowerVal.includes('\\')
    ) {
      continue;
    }

    if (prop === 'display' && !['block', 'inline-block', 'inline'].includes(val.toLowerCase())) {
      continue;
    }

    if (!/^[#a-zA-Z0-9\s.,%-]+$/.test(val)) {
      continue;
    }

    safeParts.push(`${prop}: ${val}`);
  }

  return safeParts.length > 0 ? safeParts.join('; ') : null;
}

interface ParsedAttribute {
  name: string;
  value: string;
}

function parseTagAttributes(rawAttrs: string): ParsedAttribute[] {
  const attrs: ParsedAttribute[] = [];
  let i = 0;
  const len = rawAttrs.length;

  while (i < len) {
    while (i < len && /[\s/]/.test(rawAttrs[i])) i++;
    if (i >= len) break;

    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(rawAttrs[i])) i++;
    const name = rawAttrs.slice(nameStart, i).toLowerCase();
    if (!name) {
      i++;
      continue;
    }

    while (i < len && /\s/.test(rawAttrs[i])) i++;

    let value = '';
    if (i < len && rawAttrs[i] === '=') {
      i++;
      while (i < len && /\s/.test(rawAttrs[i])) i++;
      if (i < len && (rawAttrs[i] === '"' || rawAttrs[i] === "'")) {
        const quote = rawAttrs[i];
        i++;
        const valStart = i;
        while (i < len && rawAttrs[i] !== quote) i++;
        value = rawAttrs.slice(valStart, i);
        if (i < len && rawAttrs[i] === quote) i++;
      } else {
        const valStart = i;
        while (i < len && !/[\s>]/.test(rawAttrs[i])) i++;
        value = rawAttrs.slice(valStart, i);
      }
    }

    attrs.push({ name, value });
  }

  return attrs;
}

function buildSanitizedAttributes(
  tagName: string,
  parsedAttrs: ParsedAttribute[],
  allowVariablesInUrls: boolean
): { attrsString: string; dropTag?: boolean } {
  const kept: string[] = [];
  let hasSafeHref = false;
  let hasSafeSrc = false;
  let sawRejectedSrc = false;

  for (const { name, value } of parsedAttrs) {
    // Reject ALL event handlers (onclick, onerror, onload, onfocus, etc.) and active attributes
    if (
      name.startsWith('on') ||
      name === 'srcdoc' ||
      name === 'formaction' ||
      name === 'xlink:href' ||
      name === 'xmlns' ||
      name === 'poster' ||
      name === 'background' ||
      name === 'dynsrc' ||
      name === 'lowsrc' ||
      name === 'codebase' ||
      name === 'srcset' ||
      name === 'ping' ||
      name === 'id' ||
      name === 'class' ||
      name.startsWith('data-')
    ) {
      continue;
    }

    if (tagName === 'a') {
      if (name === 'href') {
        const safeHref = sanitizeEmailUrl(value, 'href', { allowVariables: allowVariablesInUrls });
        if (safeHref) {
          kept.push(`href="${escapeAttrValueSafely(safeHref)}"`);
          hasSafeHref = true;
        }
        continue;
      }
      if (name === 'title') {
        const safeTitle = sanitizeEmailTemplateText(value, 160);
        if (safeTitle) kept.push(`title="${escapeAttrValueSafely(safeTitle)}"`);
        continue;
      }
    }

    if (tagName === 'img') {
      if (name === 'src') {
        const safeSrc = sanitizeEmailUrl(value, 'src', { allowVariables: allowVariablesInUrls });
        if (safeSrc) {
          kept.push(`src="${escapeAttrValueSafely(safeSrc)}"`);
          hasSafeSrc = true;
        } else {
          sawRejectedSrc = true;
        }
        continue;
      }
      if (name === 'alt') {
        const safeAlt = sanitizeEmailTemplateText(value, 200);
        kept.push(`alt="${escapeAttrValueSafely(safeAlt)}"`);
        continue;
      }
      if (name === 'width' || name === 'height') {
        const dim = value.trim();
        if (/^\d{1,4}(px|%)?$/.test(dim)) {
          kept.push(`${name}="${escapeAttrValueSafely(dim)}"`);
        }
        continue;
      }
    }

    if (tagName === 'td' || tagName === 'th') {
      if (name === 'colspan' || name === 'rowspan') {
        if (/^[1-9]\d{0,1}$/.test(value.trim())) {
          kept.push(`${name}="${value.trim()}"`);
        }
        continue;
      }
      if (name === 'valign') {
        const v = value.trim().toLowerCase();
        if (['top', 'middle', 'bottom'].includes(v)) {
          kept.push(`valign="${v}"`);
        }
        continue;
      }
    }

    if ((tagName === 'table' || tagName === 'td' || tagName === 'th' || tagName === 'div' || tagName === 'p') && name === 'align') {
      const a = value.trim().toLowerCase();
      if (['left', 'center', 'right'].includes(a)) {
        kept.push(`align="${a}"`);
      }
      continue;
    }

    if ((tagName === 'table' || tagName === 'td' || tagName === 'th') && (name === 'width' || name === 'height')) {
      const dim = value.trim();
      if (/^\d{1,4}(px|%)?$/.test(dim)) {
        kept.push(`${name}="${escapeAttrValueSafely(dim)}"`);
      }
      continue;
    }

    if (name === 'style') {
      const safeStyle = sanitizeEmailInlineStyle(value);
      if (safeStyle) {
        kept.push(`style="${escapeAttrValueSafely(safeStyle)}"`);
      }
      continue;
    }
  }

  if (tagName === 'a' && hasSafeHref) {
    kept.push('target="_blank"');
    kept.push('rel="noopener noreferrer"');
  }

  // If an <img> had an explicitly unsafe src (e.g. javascript:, data:) or no valid src, drop the unsafe <img> tag cleanly
  if (tagName === 'img' && (sawRejectedSrc || !hasSafeSrc)) {
    return { attrsString: '', dropTag: true };
  }

  return {
    attrsString: kept.length > 0 ? ` ${kept.join(' ')}` : '',
  };
}

function findTagEnd(
  html: string,
  startAfterOpenAngle: number
): { closePos: number; nestedLtPos: number } {
  let i = startAfterOpenAngle;
  const len = html.length;
  let quote: string | null = null;

  while (i < len) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      }
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i++;
      continue;
    }
    if (ch === '<') {
      return { closePos: -1, nestedLtPos: i };
    }
    if (ch === '>') {
      return { closePos: i, nestedLtPos: -1 };
    }
    i++;
  }
  return { closePos: -1, nestedLtPos: -1 };
}

function sanitizeEmailTemplateHtmlSinglePass(
  rawHtml: string,
  options: { allowVariablesInUrls: boolean }
): string {
  const input = stripControlChars(rawHtml).replace(/\r\n?/g, '\n');
  const len = input.length;
  const output: string[] = [];
  const openTagStack: string[] = [];

  let i = 0;
  let skipTag: string | null = null;
  let skipDepth = 0;

  while (i < len) {
    const ltIndex = input.indexOf('<', i);

    if (ltIndex === -1) {
      if (!skipTag) {
        output.push(escapeTextNodeSafely(input.slice(i)));
      }
      break;
    }

    if (ltIndex > i && !skipTag) {
      output.push(escapeTextNodeSafely(input.slice(i, ltIndex)));
    }

    // HTML comments or DOCTYPE / conditional comments
    if (input.startsWith('<!--', ltIndex)) {
      const endComment = input.indexOf('-->', ltIndex + 4);
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }

    if (input.startsWith('<!', ltIndex) || input.startsWith('<?', ltIndex)) {
      const endBang = input.indexOf('>', ltIndex + 2);
      i = endBang === -1 ? len : endBang + 1;
      continue;
    }

    const { closePos: tagClosePos, nestedLtPos } = findTagEnd(input, ltIndex + 1);
    if (nestedLtPos !== -1) {
      // Unquoted '<' inside a malformed opener: preserve prefix as escaped text if not skipping,
      // and resume scanning cleanly at the nested '<' so <scr<script>...</script> still drops <script>
      if (!skipTag) {
        output.push('&lt;');
        output.push(escapeTextNodeSafely(input.slice(ltIndex + 1, nestedLtPos)));
      }
      i = nestedLtPos;
      continue;
    }

    if (tagClosePos === -1) {
      // Unclosed '<' or malformed tag tail: escape and stop if not skipping dangerous container
      if (!skipTag) {
        output.push('&lt;');
        i = ltIndex + 1;
      } else {
        i = len;
      }
      continue;
    }

    const rawTagInner = input.slice(ltIndex + 1, tagClosePos).trim();
    i = tagClosePos + 1;

    if (!rawTagInner) {
      continue;
    }

    const isClosing = rawTagInner.startsWith('/');
    const body = isClosing ? rawTagInner.slice(1).trim() : rawTagInner;
    // Match HTML5 tag names even when separated from attributes by '/' (e.g. <svg/onload=...>)
    const tagMatch = body.match(/^([a-zA-Z][a-zA-Z0-9:-]*)(?:([\s/]+)([\s\S]*))?$/);

    if (!tagMatch) {
      if (!skipTag) {
        output.push('&lt;');
      }
      continue;
    }

    const tagName = tagMatch[1].toLowerCase();
    let attrChunk = tagMatch[3] || '';
    const hadTrailingSlashOnly = !tagMatch[3] && Boolean(tagMatch[2]?.includes('/'));
    const isSelfClosing = hadTrailingSlashOnly || attrChunk.endsWith('/');
    if (attrChunk.endsWith('/')) {
      attrChunk = attrChunk.slice(0, -1).trim();
    }

    if (skipTag) {
      if (tagName === skipTag) {
        if (isClosing) {
          skipDepth--;
          if (skipDepth <= 0) {
            skipTag = null;
            skipDepth = 0;
          }
        } else if (!isSelfClosing) {
          skipDepth++;
        }
      }
      continue;
    }

    if (DANGEROUS_CONTAINER_TAGS.has(tagName)) {
      if (!isClosing && !isSelfClosing) {
        skipTag = tagName;
        skipDepth = 1;
      }
      continue;
    }

    if (!ALLOWED_HTML_TAGS.has(tagName)) {
      // Strip unknown tag wrapper while preserving inner benign text
      continue;
    }

    if (isClosing) {
      const stackIdx = openTagStack.lastIndexOf(tagName);
      if (stackIdx !== -1) {
        while (openTagStack.length > stackIdx) {
          const popped = openTagStack.pop()!;
          output.push(`</${popped}>`);
        }
      }
      continue;
    }

    const parsedAttrs = parseTagAttributes(attrChunk);
    const { attrsString, dropTag } = buildSanitizedAttributes(
      tagName,
      parsedAttrs,
      options.allowVariablesInUrls
    );

    if (dropTag) {
      continue;
    }

    if (VOID_HTML_TAGS.has(tagName)) {
      output.push(`<${tagName}${attrsString} />`);
    } else {
      output.push(`<${tagName}${attrsString}>`);
      if (!isSelfClosing) {
        openTagStack.push(tagName);
      } else {
        output.push(`</${tagName}>`);
      }
    }
  }

  while (openTagStack.length > 0) {
    const popped = openTagStack.pop()!;
    output.push(`</${popped}>`);
  }

  return output.join('').trim();
}

/**
 * Runs deterministic multi-pass HTML allowlist sanitization (idempotent fixed point)
 * so nested/obfuscated tags, scripts, event handlers, and unsafe URL schemes are eliminated.
 */
export function sanitizeEmailTemplateHtml(
  rawHtml: unknown,
  options: { allowVariablesInUrls?: boolean } = {}
): string {
  if (typeof rawHtml !== 'string') return '';
  const allowVariablesInUrls = options.allowVariablesInUrls ?? true;

  let current = rawHtml;
  for (let pass = 0; pass < 4; pass++) {
    const next = sanitizeEmailTemplateHtmlSinglePass(current, { allowVariablesInUrls });
    if (next === current) break;
    current = next;
  }
  return current.slice(0, MAX_EMAIL_TEMPLATE_BODY_LENGTH);
}

/**
 * Extracts all {{variable}} names from a subject + HTML body pair.
 */
export function extractTemplateVariables(...inputs: Array<string | undefined | null>): string[] {
  const found = new Set<string>();
  const regex = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
  for (const text of inputs) {
    if (!text) continue;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const key = match[1].trim();
      if (key && !FORBIDDEN_VARIABLE_KEYS.has(key)) {
        found.add(key);
      }
    }
  }
  return Array.from(found);
}

/**
 * Validates that all {{...}} placeholders in subject and bodyHtml use clean syntax
 * and belong to the supported email template variable catalog.
 */
export function validateEmailTemplateVariables(
  subject: string,
  bodyHtml: string
): { valid: boolean; variables: string[]; invalidExpressions: string[] } {
  const combined = `${subject}\n${bodyHtml}`;
  const invalidExpressions: string[] = [];
  const validVariables = new Set<string>();

  const rawBraceRegex = /\{\{([\s\S]*?)\}\}/g;
  let match: RegExpExecArray | null;

  while ((match = rawBraceRegex.exec(combined)) !== null) {
    const inner = match[1].trim();
    if (!inner || !/^[a-zA-Z][a-zA-Z0-9_]{0,48}$/.test(inner)) {
      invalidExpressions.push(match[0]);
      continue;
    }
    if (FORBIDDEN_VARIABLE_KEYS.has(inner) || !SUPPORTED_VARIABLE_KEY_SET.has(inner)) {
      invalidExpressions.push(match[0]);
      continue;
    }
    validVariables.add(inner);
  }

  return {
    valid: invalidExpressions.length === 0,
    variables: Array.from(validVariables),
    invalidExpressions,
  };
}

export interface EmailTemplateRenderResult {
  subject: string;
  html: string;
  previewDocumentHtml: string;
  variablesUsed: string[];
  missingVariables: string[];
  blockedExpressions: string[];
}

export function getDefaultEmailSampleVariables(
  extra: Record<string, string | undefined | null> = {}
): Record<string, string> {
  const merged: Record<string, string> = { ...DEFAULT_SAMPLE_VARIABLE_MAP };
  for (const [k, v] of Object.entries(extra)) {
    if (!FORBIDDEN_VARIABLE_KEYS.has(k) && SUPPORTED_VARIABLE_KEY_SET.has(k) && typeof v === 'string' && v.trim()) {
      merged[k] = v.trim();
    }
  }
  return merged;
}

/**
 * Safely interpolates template variables into subject & HTML body:
 * - Dynamic values in HTML body text/attributes are HTML-escaped.
 * - Dynamic values placed in href/src URLs are re-validated against safe schemes (blocking javascript:/data:/etc.).
 * - Runs final HTML allowlist sanitization pass after interpolation.
 */
export function interpolateSafeEmailTemplate(input: {
  subject: string;
  bodyHtml: string;
  variables?: Record<string, unknown>;
  fallbackToSamples?: boolean;
}): EmailTemplateRenderResult {
  const cleanSubjectTemplate = sanitizeEmailTemplateText(
    input.subject,
    MAX_EMAIL_TEMPLATE_SUBJECT_LENGTH
  );
  const cleanBodyTemplate = sanitizeEmailTemplateHtml(input.bodyHtml, {
    allowVariablesInUrls: true,
  });

  const providedVars: Record<string, string> = {};
  if (input.variables && typeof input.variables === 'object' && !Array.isArray(input.variables)) {
    for (const [rawKey, rawVal] of Object.entries(input.variables)) {
      const key = String(rawKey).trim();
      if (
        !key ||
        FORBIDDEN_VARIABLE_KEYS.has(key) ||
        !SUPPORTED_VARIABLE_KEY_SET.has(key) ||
        rawVal === undefined ||
        rawVal === null
      ) {
        continue;
      }
      providedVars[key] = stripControlChars(String(rawVal)).slice(0, 500);
    }
  }

  const variablesUsed = extractTemplateVariables(cleanSubjectTemplate, cleanBodyTemplate);
  const missingVariables: string[] = [];
  const blockedExpressions: string[] = [];

  const resolveRawValue = (key: string): string => {
    if (Object.prototype.hasOwnProperty.call(providedVars, key)) {
      return providedVars[key];
    }
    if (input.fallbackToSamples) {
      return DEFAULT_SAMPLE_VARIABLE_MAP[key] ?? '';
    }
    if (!missingVariables.includes(key)) {
      missingVariables.push(key);
    }
    return '';
  };

  // Interpolate subject as plain text (no HTML tags)
  const renderedSubject = sanitizeEmailTemplateText(
    cleanSubjectTemplate.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_full, rawKey: string) => {
      const key = rawKey.trim();
      if (FORBIDDEN_VARIABLE_KEYS.has(key) || !SUPPORTED_VARIABLE_KEY_SET.has(key)) {
        blockedExpressions.push(`{{${key}}}`);
        return '';
      }
      return resolveRawValue(key);
    }),
    MAX_EMAIL_TEMPLATE_SUBJECT_LENGTH
  );

  // First substitute URL attribute placeholders safely and verify final scheme
  const urlAttrPattern = /(href|src)="([^"]*\{\{[^"]*\}\}[^"]*)"/gi;
  const htmlWithSafeUrls = cleanBodyTemplate.replace(
    urlAttrPattern,
    (_full, attrName: string, rawAttrVal: string) => {
      const substitutedUrl = rawAttrVal.replace(
        /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g,
        (_m, rawKey: string) => {
          const key = rawKey.trim();
          if (FORBIDDEN_VARIABLE_KEYS.has(key) || !SUPPORTED_VARIABLE_KEY_SET.has(key)) {
            blockedExpressions.push(`{{${key}}}`);
            return '';
          }
          return resolveRawValue(key);
        }
      );
      const context = attrName.toLowerCase() === 'src' ? 'src' : 'href';
      const safeUrl = sanitizeEmailUrl(substitutedUrl, context, { allowVariables: false });
      if (!safeUrl) {
        blockedExpressions.push(`${attrName.toLowerCase()}:${rawAttrVal}`);
        return context === 'href' ? 'href="#blocked-unsafe-url"' : '';
      }
      return `${attrName.toLowerCase()}="${escapeHtml(safeUrl)}"`;
    }
  );

  // Next substitute remaining {{variable}} placeholders in text/alt/title using HTML escaping
  const interpolatedBody = htmlWithSafeUrls.replace(
    /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g,
    (_full, rawKey: string) => {
      const key = rawKey.trim();
      if (FORBIDDEN_VARIABLE_KEYS.has(key) || !SUPPORTED_VARIABLE_KEY_SET.has(key)) {
        blockedExpressions.push(`{{${key}}}`);
        return '';
      }
      return escapeHtml(resolveRawValue(key));
    }
  );

  // Final idempotent sanitization pass without unresolved variable URL allowances
  const safeHtml = sanitizeEmailTemplateHtml(interpolatedBody, {
    allowVariablesInUrls: false,
  });

  return {
    subject: renderedSubject,
    html: safeHtml,
    previewDocumentHtml: buildIsolatedPreviewDocument(renderedSubject, safeHtml),
    variablesUsed,
    missingVariables,
    blockedExpressions: Array.from(new Set(blockedExpressions)),
  };
}

/**
 * Wraps already-sanitized email HTML in an isolated read-only HTML document
 * suitable for an empty-sandbox iframe (`sandbox=""` + restrictive meta CSP).
 */
export function buildIsolatedPreviewDocument(
  sanitizedSubject: string,
  sanitizedBodyHtml: string
): string {
  const safeTitle = escapeHtml(sanitizeEmailTemplateText(sanitizedSubject, MAX_EMAIL_TEMPLATE_SUBJECT_LENGTH) || 'Email Preview');
  const safeBody = sanitizedBodyHtml && sanitizedBodyHtml.trim().length > 0
    ? sanitizedBodyHtml
    : '<p style="color: #64748b; font-style: italic;">Empty template preview</p>';

  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8" />',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http:; style-src 'unsafe-inline';" />`,
    `<title>${safeTitle}</title>`,
    '<style>body{margin:0;padding:20px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#0f172a;background:#ffffff;line-height:1.55;font-size:14px;word-break:break-word;}h1,h2,h3,h4{margin:0 0 12px;color:#0f172a;line-height:1.3;}p{margin:0 0 12px;}a{color:#6d28d9;text-decoration:underline;}table{border-collapse:collapse;max-width:100%;}th,td{border:1px solid #e2e8f0;padding:8px 10px;text-align:left;}blockquote{margin:12px 0;padding:8px 14px;border-left:3px solid #cbd5e1;color:#475569;background:#f8fafc;}pre,code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;background:#f1f5f9;padding:2px 4px;border-radius:4px;}img{max-width:100%;height:auto;}</style>',
    '</head>',
    `<body>${safeBody}</body>`,
    '</html>',
  ].join('');
}
