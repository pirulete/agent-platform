// ──────────────────────────────────────────────────────────────
// Agent: Content Creator
// Genera contenido para redes sociales
// Inspirado en: marketing fitness, posts, reels
// ──────────────────────────────────────────────────────────────

import { inngest } from '../inngest/client';
import { filterPII, logPIIDetection } from '../middleware/pii-filter';

interface ContentInput {
  platform: 'instagram' | 'facebook' | 'tiktok' | 'linkedin' | 'twitter' | 'email';
  type: 'post' | 'reel' | 'story' | 'carousel' | 'email_blast';
  topic: 'tip' | 'motivation' | 'educational' | 'testimonial' | 'promotion' | 'announcement' | 'custom';
  brand: {
    name: string;
    tone: string;
    hashtags?: string[];
    forbiddenWords?: string[];
  };
  context?: string;
  includeCTA?: boolean;
}

interface GeneratedContent {
  caption: string;
  hashtags: string[];
  cta?: string;
  reelScript?: string; // para reels/stories
  carouselSlides?: Array<{ title: string; text: string }>; // para carruseles
}

export const contentCreatorAgent = inngest.createFunction(
  {
    id: 'content-creator',
    name: 'Content Creator',
    retries: 3,
    concurrency: { limit: 5 },
  },
  { event: 'agent/generate-content-post' },
  async ({ event, step }) => {
    const { tenantId, input } = event.data;
    const contentInput = input as unknown as ContentInput;

    // ── Sanitizar input ──────────────────────────────────────
    const sanitized = await step.run('sanitize', async () => {
      const result = filterPII(JSON.stringify(contentInput));
      if (result.hasPII) {
        logPIIDetection(result.masksFound, { tenantId });
      }
      return JSON.parse(result.filteredText) as ContentInput;
    });

    // ── Generar contenido ────────────────────────────────────
    const content = await step.run('generate-content', async () => {
      const litellmUrl = process.env.LITELLM_URL || 'http://localhost:4000';

      const platformLimits: Record<string, number> = {
        instagram: 2200,
        facebook: 63206,
        tiktok: 2200,
        linkedin: 3000,
        twitter: 280,
        email: 5000,
      };

      const systemPrompt = `Eres un experto en marketing fitness y creación de contenido para redes sociales.
Genera contenido engaging, relevante y que genere interacción.
Responde SIEMPRE en JSON válido.
No incluyas datos personales en el contenido.`;

      const userPrompt = `Genera contenido para:
Plataforma: ${sanitized.platform}
Tipo: ${sanitized.type}
Tema: ${sanitized.topic}
Marca: ${sanitized.brand.name}
Tono: ${sanitized.brand.tone}
Hashtags sugeridos: ${sanitized.brand.hashtags?.join(', ') || 'Ninguno'}
Palabras prohibidas: ${sanitized.brand.forbiddenWords?.join(', ') || 'Ninguna'}
Contexto adicional: ${sanitized.context || 'Ninguno'}
Incluir CTA: ${sanitized.includeCTA ? 'Sí' : 'No'}
Límite caracteres: ${platformLimits[sanitized.platform] || 2200}

Responde con JSON:
{
  "caption": "Texto principal del post",
  "hashtags": ["tag1", "tag2"],
  "cta": "Texto del call to action",
  "reelScript": "Guión para reel/story (si aplica)",
  "carouselSlides": [
    { "title": "Título de diapositiva", "text": "Texto de la diapositiva" }
  ]
}`;

      const response = await fetch(`${litellmUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer placeholder',
        },
        body: JSON.stringify({
          model: 'gpt-4o',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.9,
          max_tokens: 2000,
          response_format: { type: 'json_object' },
          metadata: { tenant_id: tenantId, agent: 'content-creator' },
        }),
      });

      const data = await response.json();
      return JSON.parse(data.choices[0]?.message?.content || '{}') as GeneratedContent;
    });

    // ── Sanitizar output ─────────────────────────────────────
    const sanitizedContent = await step.run('sanitize-output', async () => {
      const result = filterPII(content.caption);
      if (result.hasPII) {
        logPIIDetection(result.masksFound, { tenantId });
      }
      return {
        ...content,
        caption: result.filteredText,
      };
    });

    return {
      success: true,
      content: sanitizedContent,
    };
  }
);
