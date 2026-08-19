// ──────────────────────────────────────────────────────────────
// PII Filter Middleware — Ley 21.719 Chile
// ──────────────────────────────────────────────────────────────

// ── Patrones de PII chileno ──────────────────────────────────

export interface PIIPattern {
  name: string;
  regex: RegExp;
  mask: string;
  description: string;
}

export const CHILE_PII_PATTERNS: PIIPattern[] = [
  {
    name: 'RUT',
    regex: /\b\d{1,2}\.?\d{3}\.?\d{3}-[0-9kK]\b/g,
    mask: '[RUT_PROTEGIDO]',
    description: 'RUT chileno (12.345.678-K)',
  },
  {
    name: 'EMAIL',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g,
    mask: '[EMAIL_PROTEGIDO]',
    description: 'Correo electrónico',
  },
  {
    name: 'PHONE_CL',
    regex: /(?:\+?56\s?)?(?:9\s?)?\d{4}[\s-]?\d{4}\b/g,
    mask: '[TELEFONO_PROTEGIDO]',
    description: 'Teléfono chileno (+56 9 1234 5678)',
  },
  {
    name: 'CARD',
    regex: /\b(?:4[0-9]{12}(?:[0-9]{3})?|5[1-5][0-9]{14}|3[47][0-9]{13})\b/g,
    mask: '[TARJETA_PROTEGIDA]',
    description: 'Tarjeta de crédito (Visa/Mastercard/Amex)',
  },
  {
    name: 'ACCOUNT_NUMBER',
    regex: /\b(?:cuenta|cta|cuenta\s+n[uú]mero)\s*[:#]?\s*\d{6,12}\b/gi,
    mask: '[CUENTA_PROTEGIDA]',
    description: 'Número de cuenta bancaria',
  },
];

// ── Resultado del filtrado ───────────────────────────────────

export interface PIIFilterResult {
  filteredText: string;
  masksFound: Array<{
    type: string;
    original: string;
    masked: string;
  }>;
  hasPII: boolean;
}

// ── Función principal de filtrado ────────────────────────────

export function filterPII(
  text: string,
  patterns: PIIPattern[] = CHILE_PII_PATTERNS
): PIIFilterResult {
  let filteredText = text;
  const masksFound: PIIFilterResult['masksFound'] = [];

  for (const pattern of patterns) {
    const matches = filteredText.match(pattern.regex);
    if (matches) {
      for (const match of matches) {
        masksFound.push({
          type: pattern.name,
          original: match,
          masked: pattern.mask,
        });
        filteredText = filteredText.replace(match, pattern.mask);
      }
    }
  }

  return {
    filteredText,
    masksFound,
    hasPII: masksFound.length > 0,
  };
}

// ── Middleware para Fastify ───────────────────────────────────

export function piiSanitize(obj: unknown): unknown {
  if (typeof obj === 'string') {
    return filterPII(obj).filteredText;
  }

  if (Array.isArray(obj)) {
    return obj.map(piiSanitize);
  }

  if (obj && typeof obj === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      result[key] = piiSanitize(value);
    }
    return result;
  }

  return obj;
}

// ── Hook para logging de PII detectado ───────────────────────

export function logPIIDetection(
  masksFound: PIIFilterResult['masksFound'],
  context: { workflowId?: string; tenantId?: string }
): void {
  if (masksFound.length > 0) {
    console.log(JSON.stringify({
      event: 'pii_detected',
      workflowId: context.workflowId,
      tenantId: context.tenantId,
      count: masksFound.length,
      types: [...new Set(masksFound.map(m => m.type))],
      timestamp: new Date().toISOString(),
    }));
  }
}
