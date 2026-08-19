// ──────────────────────────────────────────────────────────────
// Agent: Code Reviewer
// Revisa código y entrega feedback estructurado
// Inspirado en: @ponytail-reviewer StreetMove
// ──────────────────────────────────────────────────────────────

import { inngest } from '../inngest/client';
import { filterPII, logPIIDetection } from '../middleware/pii-filter';

interface CodeReviewInput {
  code: string;
  language: 'typescript' | 'javascript' | 'python' | 'sql' | 'yaml' | 'json';
  context?: string; // qué hace este código
  rules?: string[]; // reglas específicas a aplicar
  severity?: 'all' | 'critical' | 'major' | 'minor';
}

interface CodeIssue {
  line?: number;
  severity: 'critical' | 'major' | 'minor' | 'info';
  category: 'security' | 'performance' | 'maintainability' | 'correctness' | 'style';
  message: string;
  suggestion?: string;
}

interface CodeReviewResult {
  score: number; // 0-100
  issues: CodeIssue[];
  summary: string;
  approval: 'approve' | 'request_changes' | 'comment';
}

export const codeReviewerAgent = inngest.createFunction(
  {
    id: 'code-reviewer',
    name: 'Code Reviewer',
    retries: 2,
    concurrency: { limit: 5 },
  },
  { event: 'agent/review-code' },
  async ({ event, step }) => {
    const { tenantId, input } = event.data;
    const reviewInput = input as unknown as CodeReviewInput;

    // ── Sanitizar input ──────────────────────────────────────
    const sanitized = await step.run('sanitize', async () => {
      const result = filterPII(JSON.stringify(reviewInput));
      if (result.hasPII) {
        logPIIDetection(result.masksFound, { tenantId });
      }
      return JSON.parse(result.filteredText) as CodeReviewInput;
    });

    // ── Revisión con LLM ─────────────────────────────────────
    const review = await step.run('review-code', async () => {
      const litellmUrl = process.env.LITELLM_URL || 'http://localhost:4000';

      const systemPrompt = `Eres un senior software engineer experto en code review.
Revisa el código y entrega feedback estructurado y accionable.
Enfócate en: seguridad, performance, mantenibilidad, corrección.
Responde SIEMPRE en JSON válido.
No incluyas datos personales en el feedback.`;

      const userPrompt = `Revisa este código ${sanitized.language}:

Contexto: ${sanitized.context || 'Sin contexto adicional'}
Reglas específicas: ${sanitized.rules?.join(', ') || 'Estándar'}
Severidad mínima: ${sanitized.severity || 'all'}

Código:
\`\`\`${sanitized.language}
${sanitized.code}
\`\`\`

Responde con JSON:
{
  "score": 0-100,
  "issues": [
    {
      "line": número de línea,
      "severity": "critical|major|minor|info",
      "category": "security|performance|maintainability|correctness|style",
      "message": "Descripción del problema",
      "suggestion": "Cómo corregirlo"
    }
  ],
  "summary": "Resumen general de la revisión",
  "approval": "approve|request_changes|comment"
}`;

      const response = await fetch(`${litellmUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer placeholder',
        },
        body: JSON.stringify({
          model: 'claude-sonnet',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.3,
          max_tokens: 2000,
          response_format: { type: 'json_object' },
          metadata: { tenant_id: tenantId, agent: 'code-reviewer' },
        }),
      });

      const data = await response.json();
      return JSON.parse(data.choices[0]?.message?.content || '{}') as CodeReviewResult;
    });

    // ── Filtrar por severidad ─────────────────────────────────
    const filteredReview = await step.run('filter-severity', async () => {
      if (reviewInput.severity === 'all' || !reviewInput.severity) {
        return review;
      }

      const severityOrder = { critical: 0, major: 1, minor: 2, info: 3 };
      const maxSeverity = severityOrder[reviewInput.severity];

      return {
        ...review,
        issues: review.issues.filter(
          issue => severityOrder[issue.severity] <= maxSeverity
        ),
      };
    });

    return {
      success: true,
      review: filteredReview,
    };
  }
);
