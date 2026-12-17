import { NextRequest, NextResponse } from 'next/server';
import type { ContentBlockParam, MessageParam, ToolUseBlock } from '@anthropic-ai/sdk/resources/messages/messages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import {
  ALLOWED_VISION_MEDIA_TYPES,
  AllowedImageMediaType,
  VisionImageInput,
  acquireDuplicateCallGuard,
  buildCacheKey,
  checkAnthropicRateLimit,
  detectAssistantTier,
  isAnthropicConfigured,
  releaseDuplicateCallGuard,
  sanitizeAnthropicError,
  streamClaudeTurn,
} from '@/lib/anthropic-server';
import { getGeminiClient, GEMINI_MODEL } from '@/lib/gemini-server';
import { HEALTHY_NUTRITION_SYSTEM_RULES } from '@/lib/nutrition-engine';
import { requireAuthorizedRequest, resolveAuthorizedHouseholdId } from '@/lib/server-auth';
import {
  HouseholdSnapshot,
  TOMATITO_TOOLS,
  executeTomatitoTool,
} from '@/lib/tomatito-tools';
import {
  Household,
  HouseholdMemory,
  InventoryItem,
  MealRecord,
  PurchaseHistory,
  ShoppingItem,
  TomatitoHandoffContext,
  TomatitoInteractiveCard,
  TomatitoPendingAction,
  WeeklyMealPlan,
} from '@/lib/types';

const TOMATITO_SYSTEM_PROMPT = `Eres Tomatito, el ayudante inteligente de cocina y hogar de la aplicación «Mi Casa».
Hablas siempre en español de España natural, cálido, sencillo y muy fácil de entender, pensado para cualquier persona sin conocimientos técnicos.

IDENTIDAD Y ESTILO:
- Mensajes breves, claros y directos. Evita textos largos o listas interminables.
- Nunca hagas varias preguntas en el mismo mensaje.
- Nunca uses palabras técnicas como «base de datos», «JSON», «API», «prompt», «automatización» o «inventario» si puedes decir «tu casa», «tu despensa» o «tu nevera».
- Cuando la persona dude o no sepa qué hacer, sugiérele exactamente tres acciones concretas y sencillas.

VISIÓN Y FOTOGRAFÍAS EN EL CHAT:
- Si la persona adjunta una o varias fotografías de alimentos, analiza visualmente lo que se ve, sé honesto si algo no está claro (pregunta brevemente para confirmar), nunca inventes cantidades y propón ideas saludables y prácticas aprovechando esos ingredientes y lo que ya hay en casa.
- Nunca guardes alimentos de una fotografía sin pedir confirmación primero mediante la herramienta correspondiente.

USO DE HERRAMIENTAS (OBLIGATORIO):
- Tienes herramientas reales para consultar la casa y proponer cambios. ÚSALAS siempre que te pregunten por productos, caducidades, lista de la compra, comidas o preferencias.
- Puedes llamar varias herramientas de consulta en paralelo si necesitas combinar fuentes (por ejemplo, inventario + preferencias).
- NUNCA inventes productos, cantidades, fechas ni comidas que no devuelvan las herramientas.
- Nivel 1 (consultas): ejecútalas directamente y resume los resultados con claridad.
- Nivel 2 (añadir/editar productos, compra, menú, registrar cocinado) y Nivel 3 (eliminar productos, guardar preferencias): llama a la herramienta para generar la confirmación y explica brevemente qué vas a guardar para que la persona pulse «Sí, guardar» o «Cancelar».
- NUNCA afirmes que un alimento es seguro solo por su fecha; recuerda siempre comprobar aspecto y olor.
- NUNCA infieras alergias ni preferencias sin pedir confirmación primero.

${HEALTHY_NUTRITION_SYSTEM_RULES}`;

function buildLeanHouseholdHeader(
  snapshot: HouseholdSnapshot,
  handoffContext?: TomatitoHandoffContext | null
): string {
  const { household, memory, inventory, shoppingList, weeklyPlan } = snapshot;
  const pendingShop = shoppingList.filter((s) => !s.purchased).length;
  const activePlan = weeklyPlan.filter((p) => p.status !== 'cocinado').length;

  const handoffLines =
    handoffContext && handoffContext.source === 'what_to_cook'
      ? [
          `SESIÓN RECIENTE DE «¿QUÉ PUEDO COCINAR?» (el usuario viene de ver estas fotos e ideas):`,
          `- Momento elegido: ${handoffContext.mealIntent}`,
          handoffContext.detectedIngredients.length > 0
            ? `- Ingredientes detectados en las fotos: ${handoffContext.detectedIngredients.slice(0, 20).join(', ')}`
            : '',
          handoffContext.focusedDishName
            ? `- Receta sobre la que pregunta: ${handoffContext.focusedDishName}`
            : '',
          handoffContext.proposedRecipes.length > 0
            ? `- Ideas propuestas: ${handoffContext.proposedRecipes
                .slice(0, 5)
                .map((r) => `${r.dishName} (${r.prepTime})`)
                .join('; ')}`
            : '',
        ]
      : [];

  const locationText =
    household.address ||
    household.defaultLocation ||
    [household.city, household.country].filter(Boolean).join(', ') ||
    '';

  return [
    `CONTEXTO BREVE DEL HOGAR ACTIVO (usa las herramientas para consultar el detalle real; NUNCA mezcles datos con otra casa):`,
    `- Hogar activo: ${household.name || 'Mi Casa'}${locationText ? ` (${locationText})` : ''}`,
    `- Persona: ${household.memberName || 'Usuario'} · ${household.peopleCount || 2} personas`,
    `- Alergias (RESPETAR SIEMPRE): ${household.allergies || 'Ninguna'}`,
    `- Alimentos que no gustan: ${household.dislikedFoods || 'Ninguno'}`,
    `- Resumen rápido de esta casa: ${inventory.length} productos registrados, ${pendingShop} pendientes en la compra, ${activePlan} comidas planificadas.`,
    snapshot.personalNotes
      ? `- Preferencias personales del usuario (comunes a sus casas, NO implican que haya stock): ${snapshot.personalNotes}`
      : '',
    memory?.stapleIngredients?.length
      ? `- Básicos habituales confirmados en esta casa: ${memory.stapleIngredients.slice(0, 15).join(', ')}`
      : '',
    memory?.favoriteDishes?.length
      ? `- Platos favoritos guardados en esta casa: ${memory.favoriteDishes.slice(0, 8).join(', ')}`
      : '',
    memory?.availableCookingMinutes
      ? `- Tiempo habitual para cocinar en esta casa: ${memory.availableCookingMinutes} min · Presupuesto: ${memory.budgetLevel}`
      : '',
    ...handoffLines,
  ]
    .filter(Boolean)
    .join('\n');
}

function buildConversationMessages(
  history: Array<{ role: string; text: string }>,
  currentQuestion: string,
  attachedImages: VisionImageInput[] = []
): MessageParam[] {
  const trimmedHistory = history.slice(-8);
  const olderSummary =
    history.length > 8
      ? `Resumen de mensajes anteriores: el usuario consultó previamente sobre ${history
          .slice(0, -8)
          .filter((m) => m.role === 'user')
          .slice(-3)
          .map((m) => `«${String(m.text || '').slice(0, 60)}»`)
          .join(', ')}.`
      : '';

  const normalized: Array<{ role: 'user' | 'assistant'; content: string | ContentBlockParam[] }> = [];
  for (const turn of trimmedHistory) {
    const text = typeof turn?.text === 'string' ? turn.text.trim().slice(0, 500) : '';
    if (!text) continue;
    const role: 'user' | 'assistant' = turn.role === 'user' ? 'user' : 'assistant';
    if (normalized.length === 0 && role !== 'user') continue;
    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === role && typeof prev.content === 'string') {
      prev.content = `${prev.content}\n${text}`;
    } else {
      normalized.push({ role, content: text });
    }
  }

  const finalQuestion = olderSummary ? `${olderSummary}\n\n${currentQuestion}` : currentQuestion;

  if (attachedImages.length > 0) {
    const blocks: ContentBlockParam[] = [
      ...attachedImages.map((img) => ({
        type: 'image' as const,
        source: {
          type: 'base64' as const,
          media_type: img.mediaType,
          data: img.base64,
        },
      })),
      { type: 'text' as const, text: finalQuestion },
    ];
    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === 'user' && typeof prev.content === 'string') {
      prev.content = [{ type: 'text', text: prev.content }, ...blocks];
    } else {
      normalized.push({ role: 'user', content: blocks });
    }
    return normalized as MessageParam[];
  }

  const prev = normalized[normalized.length - 1];
  if (prev && prev.role === 'user' && typeof prev.content === 'string') {
    prev.content = `${prev.content}\n${finalQuestion}`;
  } else {
    normalized.push({ role: 'user', content: finalQuestion });
  }

  return normalized as MessageParam[];
}

function encodeSse(event: Record<string, unknown>): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`);
}

export async function POST(req: NextRequest) {
  const authResult = await requireAuthorizedRequest(req);
  if (!authResult.ok) {
    return authResult.response;
  }

  const userEmail = authResult.user.email;
  const rate = checkAnthropicRateLimit(userEmail);
  if (!rate.allowed) {
    return NextResponse.json(
      {
        error: `Has enviado muchas consultas seguidas. Espera ${rate.retryAfterSeconds || 10} segundos para volver a preguntar a Tomatito.`,
      },
      { status: 429 }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Solicitud no válida.' }, { status: 400 });
  }

  const rawAttached = Array.isArray(body.attachedImages) ? body.attachedImages.slice(0, 3) : [];
  const attachedImages: VisionImageInput[] = [];
  for (const item of rawAttached) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const base64 = typeof rec.base64 === 'string' ? rec.base64.trim() : '';
    const mediaType = typeof rec.mediaType === 'string' ? rec.mediaType.trim() : 'image/jpeg';
    if (
      base64 &&
      base64.length <= 4_500_000 &&
      ALLOWED_VISION_MEDIA_TYPES.has(mediaType as AllowedImageMediaType)
    ) {
      attachedImages.push({ base64, mediaType: mediaType as AllowedImageMediaType });
    }
  }

  const rawQuestion = typeof body.question === 'string' ? body.question.trim().slice(0, 600) : '';
  const question =
    rawQuestion ||
    (attachedImages.length > 0
      ? '¿Qué alimentos ves en estas fotos y qué puedo cocinar sano y sencillo con ellos?'
      : '');
  if (!question) {
    return NextResponse.json({ error: 'Escribe o di una pregunta para Tomatito.' }, { status: 400 });
  }

  const handoffContext =
    body.handoffContext && typeof body.handoffContext === 'object'
      ? (body.handoffContext as TomatitoHandoffContext)
      : null;

  const hhAuth = resolveAuthorizedHouseholdId(authResult.user, body);
  if (!hhAuth.ok) {
    return hhAuth.response;
  }

  const wantsStream = body.stream !== false;
  const rawHousehold = (body.household as Partial<Household>) || {};
  const personalNotes =
    typeof body.personalNotes === 'string' ? body.personalNotes.trim().slice(0, 600) : '';
  const snapshot: HouseholdSnapshot = {
    household: {
      ...rawHousehold,
      id: hhAuth.householdId,
    },
    memory: (body.memory as HouseholdMemory | null) || null,
    personalNotes,
    inventory: Array.isArray(body.inventory) ? (body.inventory as InventoryItem[]).slice(0, 200) : [],
    shoppingList: Array.isArray(body.shoppingList) ? (body.shoppingList as ShoppingItem[]).slice(0, 120) : [],
    meals: Array.isArray(body.meals) ? (body.meals as MealRecord[]).slice(0, 60) : [],
    weeklyPlan: Array.isArray(body.weeklyPlan) ? (body.weeklyPlan as WeeklyMealPlan[]).slice(0, 42) : [],
    purchaseHistory: Array.isArray(body.purchaseHistory) ? (body.purchaseHistory as PurchaseHistory[]).slice(0, 25) : [],
  };

  const chatHistory = Array.isArray(body.history)
    ? (body.history as Array<{ role: string; text: string }>).slice(-12)
    : [];

  const dupKey = buildCacheKey('tomatito-inflight', userEmail, {
    householdId: hhAuth.householdId,
    question,
    imgCount: attachedImages.length,
  });
  if (!acquireDuplicateCallGuard(dupKey)) {
    return NextResponse.json(
      { error: 'Tomatito ya está respondiendo a esa misma petición. Un segundo...' },
      { status: 429 }
    );
  }

  // Fallback to Gemini ONLY if ANTHROPIC_API_KEY is not configured
  if (!isAnthropicConfigured()) {
    try {
      const leanHeader = buildLeanHouseholdHeader(snapshot, handoffContext);
      const invQuick = snapshot.inventory
        .slice(0, 60)
        .map((i) => `${i.name}: ${i.quantity} ${i.unit} (${i.location})`)
        .join(', ');
      const ai = getGeminiClient();
      const contents =
        attachedImages.length > 0
          ? [
              ...attachedImages.map((img) => ({
                inlineData: { mimeType: img.mediaType, data: img.base64 },
              })),
              {
                text: `${TOMATITO_SYSTEM_PROMPT}\n\n${leanHeader}\nProductos en casa: ${invQuick || 'ninguno'}\n\nPregunta del usuario: ${question}`,
              },
            ]
          : `${TOMATITO_SYSTEM_PROMPT}\n\n${leanHeader}\nProductos en casa: ${invQuick || 'ninguno'}\n\nPregunta del usuario: ${question}`;

      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents,
        config: {
          systemInstruction:
            'Eres Tomatito, ayudante doméstico en español de España. Responde breve, claro y solo con los datos reales.',
        },
      });
      const answer =
        response.text?.trim() ||
        'No he podido responder en este momento. Inténtalo de nuevo en unos segundos.';

      if (wantsStream) {
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encodeSse({ type: 'delta', text: answer }));
            controller.enqueue(encodeSse({ type: 'done', provider: 'gemini' }));
            controller.close();
          },
        });
        return new Response(stream, {
          headers: {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'X-Accel-Buffering': 'no',
          },
        });
      }
      return NextResponse.json({ answer, cards: [], pendingActions: [], provider: 'gemini' });
    } catch (error) {
      console.error('Error en fallback Gemini /api/ai/assistant:', error);
      return NextResponse.json(
        { error: 'No se pudo conectar con Tomatito en este momento.' },
        { status: 500 }
      );
    } finally {
      releaseDuplicateCallGuard(dupKey);
    }
  }

  // Primary Path: Anthropic Claude with Streaming + Strict Tool Use + Prompt Caching (+ Vision if photos attached)
  const leanHeader = buildLeanHouseholdHeader(snapshot, handoffContext);
  const tier = attachedImages.length > 0 ? 'vision' : detectAssistantTier(question);

  const sseStream = new ReadableStream({
    async start(controller) {
      const cards: TomatitoInteractiveCard[] = [];
      const pendingActions: TomatitoPendingAction[] = [];

      try {
        const conversation: MessageParam[] = buildConversationMessages(
          chatHistory,
          question,
          attachedImages
        );
        const MAX_TOOL_ROUNDS = 4;

        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
          const turn = await streamClaudeTurn({
            tier,
            maxTokens: tier === 'advanced' ? 2400 : 1400,
            systemPrompt: TOMATITO_SYSTEM_PROMPT,
            cachedContext: leanHeader,
            tools: TOMATITO_TOOLS,
            messages: conversation,
            route: '/api/ai/assistant',
            userScope: userEmail,
            onTextDelta: (delta) => {
              controller.enqueue(encodeSse({ type: 'delta', text: delta }));
            },
          });

          const toolUses = turn.content.filter(
            (block): block is ToolUseBlock => block.type === 'tool_use'
          );

          if (toolUses.length === 0 || turn.stopReason !== 'tool_use') {
            break;
          }

          // Execute all requested tool calls in parallel (Level 1 returns real data; Level 2/3 returns validated confirmation proposal)
          const toolResults: ContentBlockParam[] = await Promise.all(
            toolUses.map(async (toolUse) => {
              controller.enqueue(
                encodeSse({
                  type: 'tool_status',
                  toolName: toolUse.name,
                })
              );
              const out = executeTomatitoTool(
                toolUse.name,
                (toolUse.input as Record<string, unknown>) || {},
                snapshot,
                userEmail
              );

              if (out.card) {
                cards.push(out.card);
                controller.enqueue(encodeSse({ type: 'card', card: out.card }));
              }
              if (out.pendingAction) {
                pendingActions.push(out.pendingAction);
                controller.enqueue(encodeSse({ type: 'action', action: out.pendingAction }));
              }

              return {
                type: 'tool_result' as const,
                tool_use_id: toolUse.id,
                content: out.toolResultJson,
              };
            })
          );

          // Append assistant turn + tool_result turn and continue agentic loop
          conversation.push({
            role: 'assistant',
            content: turn.content as ContentBlockParam[],
          });
          conversation.push({
            role: 'user',
            content: toolResults,
          });
        }

        controller.enqueue(
          encodeSse({
            type: 'done',
            provider: 'anthropic',
            cardsCount: cards.length,
            actionsCount: pendingActions.length,
          })
        );
      } catch (error) {
        console.error('Error en streaming Tomatito /api/ai/assistant:', error);
        const msg = sanitizeAnthropicError(
          error,
          'No he podido responder ahora mismo. Comprueba tu conexión e inténtalo de nuevo.'
        );
        controller.enqueue(encodeSse({ type: 'error', error: msg }));
      } finally {
        releaseDuplicateCallGuard(dupKey);
        controller.close();
      }
    },
  });

  return new Response(sseStream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
