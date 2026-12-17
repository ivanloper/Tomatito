'use client';

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import ReactMarkdown from 'react-markdown';
import { doc, getDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChefHat,
  HelpCircle,
  ImagePlus,
  Loader2,
  Mic,
  MicOff,
  Play,
  ReceiptText,
  Send,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { db } from '@/lib/firebase';
import {
  BudgetLevel,
  CookingMealIntent,
  CookingModeRecipe,
  DayOfWeek,
  Household,
  HouseholdMemory,
  ImageCategory,
  InventoryItem,
  MealRecord,
  MealSlot,
  ProductGroup,
  PurchaseHistory,
  ShoppingCategory,
  ShoppingItem,
  StorageLocation,
  TomatitoConversationDoc,
  TomatitoHandoffContext,
  TomatitoInteractiveCard,
  TomatitoPendingAction,
  TomatitoStoredMessage,
  UnitType,
  WeeklyMealPlan,
  getCurrentWeekMondayISO,
  getTodayISO,
} from '@/lib/types';
import { authorizedFetch } from '@/lib/authorized-fetch';
import {
  CompressedImageResult,
  compressMultipleImagesForVision,
} from '@/lib/image-compress';
import {
  TOMATITO_CONVERSATION_DOC_ID,
  addInventoryItem,
  clearHouseholdConversation,
  deleteInventoryItem,
  finishShoppingTripAndArchive,
  recordCookedMealAndDeduct,
  saveHouseholdConversation,
  saveHouseholdMemory,
  saveWeeklyPlanEntries,
  transferPurchasedItemsToInventory,
  updateInventoryQuantity,
  updateShoppingItem,
  updateWeeklyPlanEntry,
  upsertShoppingItems,
} from '@/lib/household-service';
import { useVoiceAssistant } from '@/hooks/useVoiceAssistant';
import { TomatitoAvatar } from './TomatitoAvatar';
import type { AppSection } from './HomeView';
import type { VisionModalMode } from './VisionCaptureModal';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAtIso?: string;
  attachedPreviews?: string[];
  cards?: TomatitoInteractiveCard[];
  pendingActions?: TomatitoPendingAction[];
  actionStates?: Record<string, 'pending' | 'executing' | 'confirmed' | 'cancelled' | 'error'>;
  actionFeedback?: Record<string, string>;
}

interface AssistantDrawerProps {
  open: boolean;
  onClose: () => void;
  household: Household;
  uid: string;
  memory: HouseholdMemory | null;
  personalNotes?: string;
  inventory: InventoryItem[];
  shoppingList: ShoppingItem[];
  meals: MealRecord[];
  weeklyPlan: WeeklyMealPlan[];
  purchaseHistory: PurchaseHistory[];
  onNavigate?: (section: AppSection) => void;
  onOpenVision?: (mode: VisionModalMode) => void;
  onOpenWhatToCook?: (defaultIntent?: CookingMealIntent) => void;
  onStartCooking?: (recipe: CookingModeRecipe) => void;
  onNotify?: (msg: string) => void;
  initialPrompt?: string | null;
  handoffContext?: TomatitoHandoffContext | null;
  onInitialPromptConsumed?: () => void;
}

function createWelcomeMessage(householdName: string): ChatMessage {
  return {
    id: 'welcome',
    role: 'assistant',
    text: `¡Hola! Soy Tomatito, tu ayudante inteligente de ${householdName}. Pregúntame qué tienes en casa, enséñame una foto de tus alimentos o dime qué quieres apuntar en tu compra. Nunca guardaré ni borraré nada sin preguntarte primero.`,
  };
}

const TOOL_STATUS_LABELS: Record<string, string> = {
  get_home_inventory: 'Revisando lo que tienes en casa...',
  search_home_products: 'Buscando productos en tu despensa...',
  get_shopping_list: 'Mirando tu lista de la compra...',
  get_recent_meals: 'Revisando vuestras comidas recientes...',
  get_user_preferences: 'Consultando los gustos de casa...',
  get_recipe_details: 'Buscando los detalles de la receta...',
  get_expiring_products: 'Comprobando fechas de caducidad...',
  suggest_food_usage: 'Buscando ideas para aprovechar alimentos...',
  get_home_summary: 'Preparando el resumen de tu casa...',
  add_inventory_product: 'Preparando producto para guardar...',
  update_inventory_quantity: 'Preparando cambio de cantidad...',
  remove_inventory_product: 'Preparando confirmación para eliminar...',
  add_shopping_item: 'Preparando tu lista de la compra...',
  update_shopping_item: 'Preparando cambio en la compra...',
  complete_purchase: 'Preparando cierre de la compra...',
  transfer_purchase_to_inventory: 'Preparando productos comprados para tu casa...',
  generate_meal_plan: 'Preparando propuesta de menú...',
  replace_meal: 'Buscando un plato alternativo...',
  mark_meal_as_cooked: 'Preparando registro de comida...',
  update_household_memory: 'Preparando recuerdo para el hogar...',
};

const QUICK_SUGGESTIONS = [
  '¿Qué puedo cocinar?',
  '¿Qué tengo en casa?',
  '¿Qué me falta comprar?',
  '¿Cómo aprovecho estos alimentos?',
  'Hazme un menú semanal',
];

export function AssistantDrawer({
  open,
  onClose,
  household,
  uid,
  memory,
  personalNotes = '',
  inventory,
  shoppingList,
  meals,
  weeklyPlan,
  purchaseHistory,
  onNavigate,
  onOpenVision,
  onOpenWhatToCook,
  onStartCooking,
  onNotify,
  initialPrompt,
  handoffContext = null,
  onInitialPromptConsumed,
}: AssistantDrawerProps) {
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    createWelcomeMessage(household.name),
  ]);
  const [input, setInput] = useState('');
  const [attachedPhotos, setAttachedPhotos] = useState<CompressedImageResult[]>([]);
  const [compressingPhotos, setCompressingPhotos] = useState(false);
  const [loading, setLoading] = useState(false);
  const [clearingChat, setClearingChat] = useState(false);
  const [activeToolLabel, setActiveToolLabel] = useState('');
  const [showHelp, setShowHelp] = useState(false);
  const chatPhotoInputRef = useRef<HTMLInputElement | null>(null);

  // Hydrate persistent per-household conversation whenever household changes
  useEffect(() => {
    let cancelled = false;
    const welcome = createWelcomeMessage(household.name);

    const loadConversation = async () => {
      try {
        const snap = await getDoc(
          doc(db, 'households', household.id, 'conversations', TOMATITO_CONVERSATION_DOC_ID)
        );
        if (cancelled) return;
        if (snap.exists()) {
          const data = snap.data() as Partial<TomatitoConversationDoc>;
          const stored = Array.isArray(data.messages) ? data.messages : [];
          const hydrated: ChatMessage[] = stored
            .filter(
              (m): m is TomatitoStoredMessage =>
                Boolean(m) &&
                (m.role === 'user' || m.role === 'assistant') &&
                typeof m.text === 'string' &&
                m.text.trim().length > 0
            )
            .slice(-40)
            .map((m) => ({
              id: m.id || `stored_${Math.random().toString(36).slice(2)}`,
              role: m.role,
              text: m.text,
              createdAtIso: m.createdAtIso,
            }));
          setMessages(hydrated.length > 0 ? [welcome, ...hydrated] : [welcome]);
        } else {
          setMessages([welcome]);
        }
      } catch {
        if (!cancelled) {
          setMessages([welcome]);
        }
      }
    };

    void loadConversation();
    return () => {
      cancelled = true;
    };
  }, [household.id, household.name]);

  const persistMessages = useCallback(
    (originHousehold: Household, nextMessages: ChatMessage[]) => {
      const stored: TomatitoStoredMessage[] = nextMessages
        .filter((m) => m.id !== 'welcome' && m.text.trim().length > 0)
        .slice(-40)
        .map((m) => ({
          id: m.id,
          role: m.role,
          text: m.text.trim().slice(0, 4000),
          createdAtIso: m.createdAtIso || new Date().toISOString(),
        }));
      void saveHouseholdConversation(originHousehold, uid, stored).catch(() => {});
    },
    [uid]
  );

  const handleClearConversation = async () => {
    if (clearingChat || loading) return;
    setClearingChat(true);
    try {
      await clearHouseholdConversation(household.id);
      setMessages([createWelcomeMessage(household.name)]);
      onNotify?.(`Conversación de ${household.name} limpiada.`);
    } catch {
      onNotify?.('No se pudo limpiar la conversación ahora mismo.');
    } finally {
      setClearingChat(false);
    }
  };

  const isOnline = useSyncExternalStore(
    (onStoreChange) => {
      if (typeof window === 'undefined') return () => {};
      window.addEventListener('online', onStoreChange);
      window.addEventListener('offline', onStoreChange);
      return () => {
        window.removeEventListener('online', onStoreChange);
        window.removeEventListener('offline', onStoreChange);
      };
    },
    () => (typeof navigator !== 'undefined' ? navigator.onLine : true),
    () => true
  );

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const messagesRef = useRef<ChatMessage[]>(messages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const sendQuestionRef = useRef<
    (q: string, options?: { fromMicrophone?: boolean }) => void
  >(() => {});

  const voice = useVoiceAssistant((spokenText) => {
    if (spokenText.trim()) {
      sendQuestionRef.current(spokenText.trim(), { fromMicrophone: true });
    }
  });

  useEffect(() => {
    if (open) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, open, activeToolLabel]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        voice.stopListening();
        voice.stopSpeaking();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose, voice]);

  const handleAttachChatPhotos = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const remaining = 3 - attachedPhotos.length;
    if (remaining <= 0) {
      onNotify?.('Puedes adjuntar hasta 3 fotografías por mensaje.');
      return;
    }
    setCompressingPhotos(true);
    try {
      const compressed = await compressMultipleImagesForVision(
        Array.from(fileList).slice(0, remaining),
        remaining
      );
      setAttachedPhotos((prev) => [...prev, ...compressed].slice(0, 3));
    } catch {
      onNotify?.('No se pudo preparar la fotografía seleccionada.');
    } finally {
      setCompressingPhotos(false);
      if (chatPhotoInputRef.current) chatPhotoInputRef.current.value = '';
    }
  };

  const sendQuestion = useCallback(
    async (questionText: string, options?: { fromMicrophone?: boolean }) => {
      const originHousehold = household;
      const photosToSend = attachedPhotos;
      const trimmed =
        questionText.trim() ||
        (photosToSend.length > 0
          ? '¿Qué alimentos ves en estas fotos y qué puedo cocinar con ellos?'
          : '');
      if (!trimmed || loading) return;
      const shouldSpeakReply = Boolean(options?.fromMicrophone);
      voice.stopSpeaking();

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setMessages((prev) => [
          ...prev,
          { id: `u_${Date.now()}`, role: 'user', text: trimmed, createdAtIso: new Date().toISOString() },
          {
            id: `a_${Date.now() + 1}`,
            role: 'assistant',
            text: 'Parece que ahora mismo no tienes conexión a internet. Cuando vuelva la señal, pregúntame de nuevo.',
            createdAtIso: new Date().toISOString(),
          },
        ]);
        return;
      }

      setShowHelp(false);
      const nowIso = new Date().toISOString();
      const userMsgId = `u_${Date.now()}`;
      const assistantMsgId = `a_${Date.now() + 1}`;
      const priorMessages = messagesRef.current;

      const historyPayload = priorMessages.slice(-12).map((m) => ({
        role: m.role,
        text: m.text,
      }));

      const userMessageObj: ChatMessage = {
        id: userMsgId,
        role: 'user',
        text: trimmed,
        createdAtIso: nowIso,
        attachedPreviews: photosToSend.map((p) => p.previewUrl),
      };

      setMessages((prev) => [
        ...prev,
        userMessageObj,
        {
          id: assistantMsgId,
          role: 'assistant',
          text: '',
          createdAtIso: nowIso,
          cards: [],
          pendingActions: [],
          actionStates: {},
          actionFeedback: {},
        },
      ]);
      setInput('');
      setAttachedPhotos([]);
      setLoading(true);
      setActiveToolLabel(
        photosToSend.length > 0 ? 'Mirando tus fotografías...' : 'Pensando...'
      );

      let accumulatedText = '';
      let hadPendingActions = false;

      try {
        const res = await authorizedFetch('/api/ai/assistant', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            householdId: originHousehold.id,
            question: trimmed,
            stream: true,
            history: historyPayload,
            attachedImages: photosToSend.map((p) => ({
              base64: p.base64,
              mediaType: p.mediaType,
            })),
            handoffContext,
            household: originHousehold,
            memory,
            personalNotes,
            inventory,
            shoppingList,
            meals,
            weeklyPlan,
            purchaseHistory,
          }),
        });

        if (!res.ok) {
          let errMsg = 'No he podido responder ahora mismo.';
          try {
            const errJson = await res.json();
            if (errJson?.error) errMsg = errJson.error;
          } catch {
            // ignore non-json error body
          }
          throw new Error(errMsg);
        }

        const contentType = res.headers.get('content-type') || '';

        if (contentType.includes('text/event-stream') && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder('utf-8');
          let buffer = '';

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });

            const chunks = buffer.split('\n\n');
            buffer = chunks.pop() || '';

            for (const chunk of chunks) {
              const line = chunk
                .split('\n')
                .find((l) => l.startsWith('data: '));
              if (!line) continue;
              const rawJson = line.slice(6).trim();
              if (!rawJson) continue;

              let evt: Record<string, unknown>;
              try {
                evt = JSON.parse(rawJson) as Record<string, unknown>;
              } catch {
                continue;
              }

              if (evt.type === 'delta' && typeof evt.text === 'string') {
                setActiveToolLabel('');
                accumulatedText += evt.text;
                const snapshotText = accumulatedText;
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantMsgId ? { ...m, text: snapshotText } : m
                  )
                );
              } else if (evt.type === 'tool_status' && typeof evt.toolName === 'string') {
                setActiveToolLabel(
                  TOOL_STATUS_LABELS[evt.toolName] || 'Consultando tu casa...'
                );
              } else if (evt.type === 'card' && evt.card) {
                const card = evt.card as TomatitoInteractiveCard;
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantMsgId
                      ? { ...m, cards: [...(m.cards || []), card] }
                      : m
                  )
                );
              } else if (evt.type === 'action' && evt.action) {
                hadPendingActions = true;
                const action = evt.action as TomatitoPendingAction;
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantMsgId
                      ? {
                          ...m,
                          pendingActions: [...(m.pendingActions || []), action],
                          actionStates: {
                            ...(m.actionStates || {}),
                            [action.operationId]: 'pending',
                          },
                        }
                      : m
                  )
                );
              } else if (evt.type === 'error' && typeof evt.error === 'string') {
                accumulatedText = evt.error;
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantMsgId ? { ...m, text: evt.error as string } : m
                  )
                );
              }
            }
          }
        } else {
          const data = await res.json();
          accumulatedText = data.answer || 'No he podido responder ahora mismo.';
          const actions = Array.isArray(data.pendingActions) ? data.pendingActions : [];
          hadPendingActions = actions.length > 0;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    text: accumulatedText,
                    cards: Array.isArray(data.cards) ? data.cards : [],
                    pendingActions: actions,
                  }
                : m
            )
          );
        }

        // If the model only returned an action card without prose, provide a warm concise fallback
        let finalAssistantText = accumulatedText.trim();
        if (!finalAssistantText) {
          finalAssistantText = hadPendingActions
            ? 'Revisa esta propuesta y dime si quieres que la guarde:'
            : 'Aquí tienes la información de tu casa.';
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId && !m.text.trim()
                ? {
                    ...m,
                    text: finalAssistantText,
                  }
                : m
            )
          );
        } else if (shouldSpeakReply && voice.voiceRepliesEnabled) {
          voice.speakSpanish(finalAssistantText);
        }

        persistMessages(originHousehold, [
          ...priorMessages,
          userMessageObj,
          {
            id: assistantMsgId,
            role: 'assistant',
            text: finalAssistantText,
            createdAtIso: new Date().toISOString(),
          },
        ]);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'No pude conectar con Tomatito en este momento.';
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantMsgId ? { ...m, text: msg } : m))
        );
      } finally {
        setLoading(false);
        setActiveToolLabel('');
      }
    },
    [
      attachedPhotos,
      handoffContext,
      loading,
      household,
      memory,
      personalNotes,
      inventory,
      shoppingList,
      meals,
      weeklyPlan,
      purchaseHistory,
      voice,
      persistMessages,
    ]
  );

  useEffect(() => {
    sendQuestionRef.current = sendQuestion;
  }, [sendQuestion]);

  // Auto-send initialPrompt if triggered from a proactive recommendation or view button
  useEffect(() => {
    if (!open || !initialPrompt || loading) return;
    const promptToRun = initialPrompt;
    const timer = window.setTimeout(() => {
      onInitialPromptConsumed?.();
      sendQuestionRef.current(promptToRun);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, initialPrompt, loading, onInitialPromptConsumed]);

  // Execute a confirmed Level 2 / Level 3 action via server gate + real Firestore service
  const handleConfirmAction = async (
    msgId: string,
    action: TomatitoPendingAction
  ) => {
    const originHousehold = household;
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? {
              ...m,
              actionStates: { ...(m.actionStates || {}), [action.operationId]: 'executing' },
            }
          : m
      )
    );

    try {
      const gateRes = await authorizedFetch('/api/ai/tomatito/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operationId: action.operationId,
          householdId: originHousehold.id,
        }),
      });
      const gateData = await gateRes.json();
      if (!gateRes.ok || !gateData.approved) {
        throw new Error(gateData.error || 'No se pudo validar esta operación.');
      }

      const validatedAction = gateData.action as TomatitoPendingAction;
      const p = validatedAction.payload;
      let successMsg = 'Guardado correctamente.';

      switch (validatedAction.toolName) {
        case 'add_inventory_product': {
          await addInventoryItem(originHousehold, uid, {
            name: String(p.name || 'Producto'),
            category: String(p.category || 'Otros alimentos'),
            group: (p.group as ProductGroup) || 'alimentacion',
            quantity: Number(p.quantity) || 1,
            unit: (p.unit as UnitType) || 'unidades',
            location: (p.location as StorageLocation) || 'despensa',
            minQuantity: Number(p.minQuantity) || 1,
            expiryDate: String(p.expiryDate || ''),
            expiryType: (p.expiryType as 'ninguna' | 'caducidad' | 'consumo_preferente') || 'ninguna',
            notes: String(p.notes || ''),
          });
          successMsg = `He guardado «${String(p.name)}» en ${originHousehold.name}.`;
          break;
        }

        case 'update_inventory_quantity': {
          await updateInventoryQuantity(
            originHousehold.id,
            String(p.itemId),
            Number(p.newQuantity)
          );
          successMsg = `Actualizado «${String(p.itemName)}» a ${Number(p.newQuantity)} ${String(p.unit || '')}.`;
          break;
        }

        case 'remove_inventory_product': {
          await deleteInventoryItem(originHousehold.id, String(p.itemId));
          successMsg = `«${String(p.itemName)}» eliminado de ${originHousehold.name}.`;
          break;
        }

        case 'add_shopping_item': {
          const items = Array.isArray(p.items)
            ? (p.items as Array<{
                name: string;
                quantity: number;
                unit: UnitType;
                category: ShoppingCategory;
                notes?: string;
              }>)
            : [];
          await upsertShoppingItems(
            originHousehold,
            uid,
            shoppingList,
            items.map((it) => ({
              name: it.name,
              quantity: it.quantity,
              unit: it.unit,
              category: it.category,
              source: 'manual',
              notes: it.notes || 'Añadido con Tomatito',
            }))
          );
          successMsg =
            items.length === 1
              ? `«${items[0].name}» añadido a la compra de ${originHousehold.name}.`
              : `${items.length} productos añadidos a la compra de ${originHousehold.name}.`;
          break;
        }

        case 'update_shopping_item': {
          await updateShoppingItem(originHousehold.id, String(p.itemId), {
            quantity: Number(p.quantity),
            purchased: Boolean(p.purchased),
          });
          successMsg = `Lista de la compra actualizada para «${String(p.itemName)}».`;
          break;
        }

        case 'complete_purchase': {
          const ids = new Set<string>(
            Array.isArray(p.itemIds) ? (p.itemIds as string[]) : []
          );
          const purchasedItems = shoppingList.filter((s) => ids.has(s.id));
          await finishShoppingTripAndArchive(
            originHousehold,
            uid,
            purchasedItems,
            String(p.notes || 'Compra cerrada con Tomatito')
          );
          successMsg = `Compra archivada con ${purchasedItems.length} productos.`;
          break;
        }

        case 'transfer_purchase_to_inventory': {
          const ids = new Set<string>(
            Array.isArray(p.shoppingItemIds) ? (p.shoppingItemIds as string[]) : []
          );
          const toTransfer = shoppingList.filter((s) => ids.has(s.id));
          const res = await transferPurchasedItemsToInventory(
            originHousehold,
            uid,
            toTransfer,
            inventory
          );
          successMsg = `${res.transferredCount} productos incorporados a ${originHousehold.name}.`;
          break;
        }

        case 'generate_meal_plan': {
          const entries = Array.isArray(p.entries)
            ? (p.entries as Array<{
                dayOfWeek: DayOfWeek;
                slot: MealSlot;
                dishName: string;
                prepTime: string;
                ingredients: string[];
                missingIngredients: string[];
                steps: string[];
                imageCategory: ImageCategory;
              }>)
            : [];
          const weekStart = getCurrentWeekMondayISO();
          await saveWeeklyPlanEntries(
            originHousehold,
            uid,
            entries.map((e) => ({
              weekStart,
              dayOfWeek: e.dayOfWeek,
              slot: e.slot,
              dishName: e.dishName,
              prepTime: e.prepTime,
              servings: originHousehold.peopleCount || 2,
              ingredients: e.ingredients,
              missingIngredients: e.missingIngredients,
              steps: e.steps,
              imageCategory: e.imageCategory,
              status: 'aceptado',
            }))
          );
          successMsg = `Menú guardado con ${entries.length} comidas en tu plan semanal.`;
          break;
        }

        case 'replace_meal': {
          const existingPlanId = String(p.existingPlanId || '');
          if (existingPlanId) {
            await updateWeeklyPlanEntry(originHousehold.id, existingPlanId, {
              dishName: String(p.dishName),
              prepTime: String(p.prepTime || '30 min'),
              ingredients: Array.isArray(p.ingredients) ? (p.ingredients as string[]) : [],
              missingIngredients: Array.isArray(p.missingIngredients)
                ? (p.missingIngredients as string[])
                : [],
              steps: Array.isArray(p.steps) ? (p.steps as string[]) : [],
              imageCategory: (p.imageCategory as ImageCategory) || 'cuchara',
            });
          } else {
            await saveWeeklyPlanEntries(originHousehold, uid, [
              {
                weekStart: getCurrentWeekMondayISO(),
                dayOfWeek: p.dayOfWeek as DayOfWeek,
                slot: p.slot as MealSlot,
                dishName: String(p.dishName),
                prepTime: String(p.prepTime || '30 min'),
                servings: originHousehold.peopleCount || 2,
                ingredients: Array.isArray(p.ingredients) ? (p.ingredients as string[]) : [],
                missingIngredients: Array.isArray(p.missingIngredients)
                  ? (p.missingIngredients as string[])
                  : [],
                steps: Array.isArray(p.steps) ? (p.steps as string[]) : [],
                imageCategory: (p.imageCategory as ImageCategory) || 'cuchara',
                status: 'aceptado',
              },
            ]);
          }
          successMsg = `Plato actualizado a «${String(p.dishName)}».`;
          break;
        }

        case 'mark_meal_as_cooked': {
          const deductions = Array.isArray(p.deductions)
            ? (p.deductions as Array<{ itemId: string; itemName: string; newQuantity: number }>)
            : [];
          await recordCookedMealAndDeduct(
            originHousehold,
            uid,
            {
              dishName: String(p.dishName),
              mealDate: getTodayISO(),
              mealType: (p.mealType as MealSlot) || 'comida',
              mainIngredients: deductions.map((d) => d.itemName),
              servings: Number(p.servings) || originHousehold.peopleCount || 2,
              recipeSummary: 'Registrado con Tomatito',
              imageCategory: 'cuchara',
            },
            deductions.map((d) => ({ itemId: d.itemId, newQuantity: d.newQuantity }))
          );
          successMsg = `Anotado «${String(p.dishName)}» en tus comidas preparadas.`;
          break;
        }

        case 'update_household_memory': {
          const nextFav = [...(memory?.favoriteDishes || [])];
          if (typeof p.addFavoriteDish === 'string' && p.addFavoriteDish) {
            nextFav.push(p.addFavoriteDish);
          }
          const nextDisliked = [...(memory?.dislikedDishes || [])];
          if (typeof p.addDislikedDish === 'string' && p.addDislikedDish) {
            nextDisliked.push(p.addDislikedDish);
          }
          const nextStaples = [...(memory?.stapleIngredients || [])];
          if (typeof p.addStapleIngredient === 'string' && p.addStapleIngredient) {
            nextStaples.push(p.addStapleIngredient);
          }
          await saveHouseholdMemory(originHousehold, uid, memory, {
            favoriteDishes: nextFav,
            dislikedDishes: nextDisliked,
            stapleIngredients: nextStaples,
            ...(typeof p.cookingStyle === 'string' && p.cookingStyle
              ? { cookingStyle: p.cookingStyle }
              : {}),
            ...(typeof p.availableCookingMinutes === 'number'
              ? { availableCookingMinutes: p.availableCookingMinutes }
              : {}),
            ...(p.budgetLevel ? { budgetLevel: p.budgetLevel as BudgetLevel } : {}),
            ...(typeof p.menuPreferences === 'string' && p.menuPreferences
              ? { menuPreferences: p.menuPreferences }
              : {}),
          });
          successMsg = `Guardado en la memoria de ${originHousehold.name}.`;
          break;
        }
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? {
                ...m,
                actionStates: { ...(m.actionStates || {}), [action.operationId]: 'confirmed' },
                actionFeedback: { ...(m.actionFeedback || {}), [action.operationId]: successMsg },
              }
            : m
        )
      );
      onNotify?.(successMsg);
    } catch (err) {
      const errMsg =
        err instanceof Error ? err.message : 'No se pudo completar el cambio.';
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? {
                ...m,
                actionStates: { ...(m.actionStates || {}), [action.operationId]: 'error' },
                actionFeedback: { ...(m.actionFeedback || {}), [action.operationId]: errMsg },
              }
            : m
        )
      );
    }
  };

  const handleCancelAction = (msgId: string, operationId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? {
              ...m,
              actionStates: { ...(m.actionStates || {}), [operationId]: 'cancelled' },
              actionFeedback: {
                ...(m.actionFeedback || {}),
                [operationId]: 'Cancelado. No se ha modificado nada.',
              },
            }
          : m
      )
    );
  };

  if (!open) return null;

  const handleCloseDrawer = () => {
    voice.stopListening();
    voice.stopSpeaking();
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Asistente Tomatito"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleCloseDrawer();
      }}
      className="fixed inset-0 z-50 flex justify-end bg-navy/45 backdrop-blur-[2px] animate-in fade-in duration-150"
    >
      <div className="flex h-[100dvh] w-full max-w-lg flex-col bg-canvas shadow-[0_20px_50px_rgba(11,47,80,0.28)]">
        {/* Tomatito Header — Authoritative Navy Anchor */}
        <div className="flex items-center justify-between gap-2 bg-navy text-white px-4 py-3 pt-[calc(0.75rem+env(safe-area-inset-top))] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <TomatitoAvatar size={44} className="ring-2 ring-white/20" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-lg font-extrabold text-white leading-tight">
                  Tomatito
                </h2>
                <span
                  className={`text-[11px] font-bold ${
                    isOnline ? 'text-brand-soft' : 'text-cream'
                  }`}
                >
                  · {isOnline ? 'En línea' : 'Sin conexión'}
                </span>
              </div>
              <p className="text-xs text-white/80 truncate">
                {household.name} · Tu ayudante inteligente
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {messages.length > 1 && (
              <button
                type="button"
                onClick={handleClearConversation}
                disabled={clearingChat || loading}
                aria-label={`Limpiar conversación de ${household.name}`}
                title="Limpiar conversación de esta casa"
                className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/12 text-white/85 hover:bg-white/22 hover:text-white transition-colors active:scale-[0.96] disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}

            {voice.speechOutputSupported && (
              <button
                type="button"
                onClick={() => {
                  if (voice.speaking) voice.stopSpeaking();
                  voice.setVoiceRepliesEnabled((v) => !v);
                }}
                aria-label={
                  voice.voiceRepliesEnabled
                    ? 'Silenciar respuestas por voz de Tomatito'
                    : 'Activar respuestas por voz al usar el micrófono'
                }
                title={
                  voice.voiceRepliesEnabled
                    ? 'Voz activa solo al hablar por micrófono (pulsar para silenciar)'
                    : 'Voz silenciada (pulsar para activar al hablar por micrófono)'
                }
                className={`flex h-10 w-10 items-center justify-center rounded-xl transition-colors active:scale-[0.96] cursor-pointer ${
                  voice.voiceRepliesEnabled
                    ? 'bg-brand text-white hover:bg-brand-hover'
                    : 'bg-white/12 text-white/85 hover:bg-white/22 hover:text-white'
                }`}
              >
                {voice.voiceRepliesEnabled ? (
                  <Volume2 className="h-4 w-4" />
                ) : (
                  <VolumeX className="h-4 w-4" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowHelp((v) => !v)}
              aria-label="Ayuda de Tomatito"
              title="¿Qué puedo hacer con Tomatito?"
              className={`flex h-10 w-10 items-center justify-center rounded-xl transition-colors active:scale-[0.96] cursor-pointer ${
                showHelp
                  ? 'bg-brand text-white'
                  : 'bg-white/12 text-white/85 hover:bg-white/22 hover:text-white'
              }`}
            >
              <HelpCircle className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={handleCloseDrawer}
              aria-label="Cerrar Tomatito"
              className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/12 text-white hover:bg-white/22 transition-colors active:scale-[0.96] cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Inline Help Screen with Tomatito + 3 Concrete Actions */}
        {showHelp && (
          <div className="border-b border-cream-line bg-cream px-4 py-4 space-y-3 shrink-0">
            <div className="flex items-start gap-3">
              <TomatitoAvatar size={46} />
              <div className="space-y-0.5">
                <p className="font-display text-sm font-extrabold text-navy">
                  ¿Por dónde empezamos?
                </p>
                <p className="text-xs text-ink-secondary leading-relaxed">
                  Elige una de estas tres acciones sencillas o pregúntame con tu voz o teclado:
                </p>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => sendQuestion('¿Qué alimentos están próximos a caducar y qué puedo cocinar con ellos?')}
                className="flex min-h-[44px] items-center justify-between rounded-xl border border-cream-line bg-surface px-3.5 py-2.5 text-left text-xs font-semibold text-navy hover:border-brand hover:bg-brand-soft/40 transition-colors active:scale-[0.98] cursor-pointer"
              >
                <span>1. Revisar lo que caduca pronto y ver recetas</span>
                <ArrowRight className="h-4 w-4 text-brand shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowHelp(false);
                  onClose();
                  onOpenVision?.('photo');
                }}
                className="flex min-h-[44px] items-center justify-between rounded-xl border border-cream-line bg-surface px-3.5 py-2.5 text-left text-xs font-semibold text-navy hover:border-brand hover:bg-brand-soft/40 transition-colors active:scale-[0.98] cursor-pointer"
              >
                <span>2. Añadir alimentos haciendo una foto a tu nevera o compra</span>
                <ArrowRight className="h-4 w-4 text-brand shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => sendQuestion('Prepara un menú equilibrado para 3 días con comida y cena')}
                className="flex min-h-[44px] items-center justify-between rounded-xl border border-cream-line bg-surface px-3.5 py-2.5 text-left text-xs font-semibold text-navy hover:border-brand hover:bg-brand-soft/40 transition-colors active:scale-[0.98] cursor-pointer"
              >
                <span>3. Preparar un menú sencillo para los próximos 3 días</span>
                <ArrowRight className="h-4 w-4 text-brand shrink-0" />
              </button>
            </div>
          </div>
        )}

        {/* Messages Feed */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 space-y-4">
          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={msg.id}
                className={`flex items-end gap-2.5 ${isUser ? 'justify-end' : 'justify-start'}`}
              >
                {!isUser && <TomatitoAvatar size={34} className="mb-1" />}

                <div
                  className={`max-w-[85%] space-y-2.5 ${isUser ? 'items-end' : 'items-start'}`}
                >
                  {msg.attachedPreviews && msg.attachedPreviews.length > 0 && (
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {msg.attachedPreviews.map((src, pIdx) => (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          key={pIdx}
                          src={src}
                          alt={`Foto adjunta ${pIdx + 1}`}
                          className="h-20 w-20 rounded-xl object-cover border border-line"
                        />
                      ))}
                    </div>
                  )}

                  {msg.text && (
                    <div
                      className={`rounded-2xl px-4 py-3 text-sm leading-relaxed break-words ${
                        isUser
                          ? 'rounded-br-md bg-brand text-white whitespace-pre-wrap'
                          : 'rounded-bl-md border border-line bg-surface text-ink shadow-[0_1px_2px_rgba(19,35,27,0.035)]'
                      }`}
                    >
                      {isUser ? (
                        msg.text
                      ) : (
                        <div className="space-y-2">
                          <ReactMarkdown
                            components={{
                              p: ({ children }) => (
                                <p className="leading-relaxed last:mb-0">{children}</p>
                              ),
                              strong: ({ children }) => (
                                <strong className="font-bold text-ink">{children}</strong>
                              ),
                              em: ({ children }) => (
                                <em className="italic font-semibold text-ink">{children}</em>
                              ),
                              ul: ({ children }) => (
                                <ul className="list-disc pl-5 space-y-1">{children}</ul>
                              ),
                              ol: ({ children }) => (
                                <ol className="list-decimal pl-5 space-y-1">{children}</ol>
                              ),
                              li: ({ children }) => (
                                <li className="leading-relaxed">{children}</li>
                              ),
                              h1: ({ children }) => (
                                <p className="font-display font-bold text-base text-ink">{children}</p>
                              ),
                              h2: ({ children }) => (
                                <p className="font-display font-bold text-sm text-ink">{children}</p>
                              ),
                              h3: ({ children }) => (
                                <p className="font-display font-bold text-sm text-ink">{children}</p>
                              ),
                              code: ({ children }) => (
                                <code className="rounded bg-surface-muted px-1.5 py-0.5 text-xs font-semibold text-brand-ink">
                                  {children}
                                </code>
                              ),
                            }}
                          >
                            {msg.text}
                          </ReactMarkdown>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Interactive Cards */}
                  {!isUser &&
                    msg.cards?.map((card, idx) => (
                      <div
                        key={`${msg.id}_card_${idx}`}
                        className="rounded-2xl border border-line bg-surface p-3.5 shadow-[0_1px_2px_rgba(19,35,27,0.035)] space-y-2.5"
                      >
                        {card.type === 'expiring' && (
                          <>
                            <p className="font-display text-xs font-bold text-ink">
                              {card.title}
                            </p>
                            <ul className="space-y-1.5">
                              {card.items.map((it) => (
                                <li
                                  key={it.id}
                                  className="flex items-center justify-between gap-2 text-xs"
                                >
                                  <span className="font-semibold text-ink truncate">
                                    {it.name} ({it.quantity} {it.unit})
                                  </span>
                                  <span
                                    className={`shrink-0 font-bold tabular-nums ${
                                      it.urgent ? 'text-danger' : 'text-warning-ink'
                                    }`}
                                  >
                                    {it.expiryLabel}
                                  </span>
                                </li>
                              ))}
                            </ul>
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onNavigate?.(card.ctaSection);
                              }}
                              className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-brand-soft px-3 py-2 text-xs font-semibold text-brand-ink hover:bg-brand-soft-hover transition-colors cursor-pointer"
                            >
                              <span>{card.ctaLabel}</span>
                              <ArrowRight className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}

                        {card.type === 'inventory' && (
                          <>
                            <p className="font-display text-xs font-bold text-ink">{card.title}</p>
                            <ul className="space-y-1.5">
                              {card.items.map((it) => (
                                <li
                                  key={it.id}
                                  className="flex items-center justify-between gap-2 text-xs"
                                >
                                  <span className="font-semibold text-ink truncate">
                                    {it.name}
                                  </span>
                                  <span className="shrink-0 text-ink-muted tabular-nums">
                                    {it.quantity} {it.unit} · {it.location}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </>
                        )}

                        {card.type === 'shopping' && (
                          <>
                            <p className="font-display text-xs font-bold text-ink">{card.title}</p>
                            <ul className="space-y-1">
                              {card.items.map((it) => (
                                <li
                                  key={it.id}
                                  className="flex items-center justify-between gap-2 text-xs text-ink"
                                >
                                  <span className={it.purchased ? 'line-through text-ink-muted' : 'font-semibold'}>
                                    {it.name}
                                  </span>
                                  <span className="text-ink-muted tabular-nums">
                                    {it.quantity} {it.unit}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </>
                        )}

                        {card.type === 'recipe' && (
                          <>
                            <p className="font-display text-sm font-bold text-ink">{card.title}</p>
                            <p className="text-xs text-ink-secondary">
                              {card.prepTime} · {card.servings} personas · {card.summary}
                            </p>
                            {card.ingredients.length > 0 && (
                              <p className="text-xs text-ink">
                                <strong>Ingredientes:</strong> {card.ingredients.join(', ')}
                              </p>
                            )}
                            {onStartCooking && (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onStartCooking({
                                    dishName: card.title,
                                    prepTime: card.prepTime,
                                    servings: card.servings,
                                    summary: card.summary,
                                    ingredients: card.ingredients,
                                    steps: card.steps,
                                    imageCategory: card.imageCategory,
                                  });
                                }}
                                className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-brand px-3 py-2 text-xs font-semibold text-white hover:bg-brand-hover transition-colors cursor-pointer"
                              >
                                <Play className="h-3.5 w-3.5" />
                                <span>Vamos a cocinar</span>
                              </button>
                            )}
                          </>
                        )}

                        {card.type === 'summary' && (
                          <>
                            <p className="font-display text-xs font-bold text-ink">{card.title}</p>
                            <div className="grid grid-cols-2 gap-2 text-xs">
                              <div className="rounded-xl bg-surface-subtle border border-line-subtle px-3 py-2">
                                <span className="block text-ink-muted">Disponibles</span>
                                <strong className="text-sm text-ink tabular-nums">{card.availableCount}</strong>
                              </div>
                              <div className="rounded-xl bg-warning-soft border border-warning-line px-3 py-2">
                                <span className="block text-warning-ink">Caducan pronto</span>
                                <strong className="text-sm text-warning-ink tabular-nums">{card.expiringCount}</strong>
                              </div>
                              <div className="rounded-xl bg-surface-subtle border border-line-subtle px-3 py-2">
                                <span className="block text-ink-muted">En la compra</span>
                                <strong className="text-sm text-ink tabular-nums">{card.pendingShoppingCount}</strong>
                              </div>
                              <div className="rounded-xl bg-brand-soft border border-brand-line px-3 py-2">
                                <span className="block text-brand-ink">Menú activo</span>
                                <strong className="text-sm text-brand-ink tabular-nums">{card.plannedMealsCount}</strong>
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    ))}

                  {/* Level 2 / Level 3 Action Confirmation Cards */}
                  {!isUser &&
                    msg.pendingActions?.map((action) => {
                      const state = msg.actionStates?.[action.operationId] || 'pending';
                      const feedback = msg.actionFeedback?.[action.operationId];
                      const isSensitive = action.level === 3;

                      return (
                        <div
                          key={action.operationId}
                          className={`rounded-2xl border p-3.5 space-y-3 ${
                            isSensitive
                              ? 'border-danger-line bg-danger-soft'
                              : 'border-brand-line bg-brand-soft'
                          }`}
                        >
                          <div className="flex items-start gap-2">
                            {isSensitive && (
                              <AlertTriangle className="h-4 w-4 text-danger shrink-0 mt-0.5" />
                            )}
                            <div className="space-y-1">
                              <p className="font-display text-xs font-bold text-ink">
                                {action.title}
                              </p>
                              <p className="text-xs text-ink-secondary leading-relaxed">
                                {action.confirmationPrompt}
                              </p>
                            </div>
                          </div>

                          {state === 'pending' && (
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => handleConfirmAction(msg.id, action)}
                                className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-white transition-colors cursor-pointer ${
                                  isSensitive
                                    ? 'bg-danger hover:bg-danger-hover'
                                    : 'bg-brand hover:bg-brand-hover'
                                }`}
                              >
                                <Check className="h-4 w-4" />
                                <span>{action.confirmButtonLabel}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleCancelAction(msg.id, action.operationId)}
                                className="flex min-h-[44px] items-center justify-center rounded-xl border border-line-strong bg-surface px-3 py-2 text-xs font-semibold text-ink hover:bg-surface-subtle transition-colors cursor-pointer"
                              >
                                Cancelar
                              </button>
                            </div>
                          )}

                          {state === 'executing' && (
                            <div className="flex items-center gap-2 text-xs font-semibold text-brand">
                              <Loader2 className="h-4 w-4 animate-spin" />
                              <span>Guardando cambio en tu casa...</span>
                            </div>
                          )}

                          {state === 'confirmed' && (
                            <div className="flex items-center gap-2 text-xs font-semibold text-brand-ink">
                              <CheckCircle2 className="h-4 w-4 shrink-0" />
                              <span>{feedback}</span>
                            </div>
                          )}

                          {state === 'cancelled' && (
                            <p className="text-xs font-semibold text-ink-muted">{feedback}</p>
                          )}

                          {state === 'error' && (
                            <p className="text-xs font-semibold text-danger">{feedback}</p>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>
            );
          })}

          {loading && activeToolLabel && (
            <div className="flex items-center gap-2.5 pl-1">
              <TomatitoAvatar size={32} />
              <div className="inline-flex items-center gap-2 rounded-2xl border border-line bg-surface px-3.5 py-2 text-xs font-semibold text-ink-secondary">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-brand" />
                <span>{activeToolLabel}</span>
              </div>
            </div>
          )}

          {/* Starter Quick Suggestions when conversation is fresh */}
          {messages.length <= 1 && !loading && (
            <div className="pt-2 space-y-2">
              <p className="text-xs font-bold text-navy">Preguntas rápidas:</p>
              <div className="grid grid-cols-1 gap-2">
                {QUICK_SUGGESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => sendQuestion(q)}
                    className="min-h-[44px] rounded-xl border border-line bg-surface px-3.5 py-2.5 text-left text-sm font-semibold text-navy hover:border-brand hover:bg-brand-soft/50 transition-[background-color,border-color,transform] duration-150 active:scale-[0.98] cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        {/* Voice feedback banner */}
        {(voice.listening || voice.voiceError) && (
          <div className="border-t border-line bg-cream px-4 py-2 text-xs font-semibold text-navy shrink-0">
            {voice.listening ? (
              <span>
                Escuchando en español... {voice.interimText ? `«${voice.interimText}»` : 'Habla ahora'}
              </span>
            ) : (
              <span className="text-danger">{voice.voiceError}</span>
            )}
          </div>
        )}

        {/* Quick What To Cook / Vision / Receipt Bar + Attached Photos + Input */}
        <div className="border-t border-line bg-surface px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] space-y-2.5 shrink-0">
          <input
            ref={chatPhotoInputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={(e) => handleAttachChatPhotos(e.target.files)}
            className="hidden"
          />

          {(onOpenWhatToCook || onOpenVision) && (
            <div className="grid grid-cols-3 gap-1.5">
              {onOpenWhatToCook && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenWhatToCook();
                  }}
                  className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-brand px-2.5 text-xs font-semibold text-white hover:bg-brand-hover transition-[background-color,transform] duration-150 active:scale-[0.97] cursor-pointer"
                >
                  <ChefHat className="h-4 w-4 shrink-0" />
                  <span className="truncate">¿Qué cocinar?</span>
                </button>
              )}
              {onOpenVision && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenVision('photo');
                    }}
                    className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-brand-line bg-brand-soft px-2.5 text-xs font-semibold text-brand-ink hover:bg-brand-soft-hover transition-[background-color,transform] duration-150 active:scale-[0.97] cursor-pointer"
                  >
                    <Camera className="h-4 w-4 shrink-0" />
                    <span className="truncate">Añadir foto</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenVision('ticket');
                    }}
                    className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-cream-line bg-cream px-2.5 text-xs font-semibold text-navy hover:border-brand transition-[border-color,transform] duration-150 active:scale-[0.97] cursor-pointer"
                  >
                    <ReceiptText className="h-4 w-4 shrink-0 text-brand" />
                    <span className="truncate">Leer ticket</span>
                  </button>
                </>
              )}
            </div>
          )}

          {/* Pending Photo Previews Attached to Next Message */}
          {attachedPhotos.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {attachedPhotos.map((photo, idx) => (
                <div
                  key={idx}
                  className="relative h-14 w-14 shrink-0 rounded-xl overflow-hidden border border-brand-line"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.previewUrl}
                    alt={`Foto adjunta ${idx + 1}`}
                    className="h-full w-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setAttachedPhotos((prev) => prev.filter((_, i) => i !== idx))
                    }
                    aria-label={`Quitar foto adjunta ${idx + 1}`}
                    className="absolute top-0.5 right-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-navy/85 text-white hover:bg-danger cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
              <span className="text-[11px] font-medium text-ink-muted whitespace-nowrap">
                {attachedPhotos.length}/3 fotos listas
              </span>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendQuestion(input);
            }}
            className="flex items-center gap-2"
          >
            <button
              type="button"
              disabled={loading || compressingPhotos || attachedPhotos.length >= 3}
              onClick={() => chatPhotoInputRef.current?.click()}
              aria-label="Adjuntar fotografía de alimentos"
              title="Adjuntar foto de alimentos"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-line-strong bg-surface-subtle text-brand hover:bg-brand-soft disabled:opacity-45 transition-[background-color,transform] duration-150 active:scale-[0.96] cursor-pointer"
            >
              {compressingPhotos ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <ImagePlus className="h-5 w-5" />
              )}
            </button>

            {voice.speechInputSupported && (
              <button
                type="button"
                disabled={loading}
                onClick={() => (voice.listening ? voice.stopListening() : voice.startListening())}
                aria-label={voice.listening ? 'Detener micrófono' : 'Hablar con Tomatito'}
                title={voice.listening ? 'Pulsa para parar' : 'Hablar con Tomatito'}
                className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.96] cursor-pointer ${
                  voice.listening
                    ? 'border-danger bg-danger text-white'
                    : 'border-line-strong bg-surface-subtle text-brand hover:bg-brand-soft'
                }`}
              >
                {voice.listening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
              </button>
            )}

            <input
              type="text"
              enterKeyHint="send"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={loading}
              aria-label="Escribe a Tomatito"
              placeholder={
                attachedPhotos.length > 0
                  ? 'Pregúntale sobre tus fotos...'
                  : 'Escribe a Tomatito...'
              }
              className="flex-1 min-w-0 min-h-[48px] rounded-2xl border border-line-strong bg-surface-subtle px-4 text-base text-ink placeholder:text-ink-muted focus:border-brand focus:bg-surface focus:ring-3 focus:ring-brand/15 focus:outline-none transition-[background-color,border-color,box-shadow]"
            />

            <button
              type="submit"
              disabled={loading || (!input.trim() && attachedPhotos.length === 0)}
              aria-label="Enviar mensaje"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand text-white hover:bg-brand-hover active:bg-brand-active active:scale-[0.96] disabled:opacity-45 transition-[background-color,transform] duration-150 cursor-pointer"
            >
              {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5" />}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

export const TomatitoDrawer = AssistantDrawer;
