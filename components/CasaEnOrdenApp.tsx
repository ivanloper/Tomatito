'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { collection, doc, limit, onSnapshot, query, where } from 'firebase/firestore';
import { AnimatePresence, motion } from 'motion/react';
import {
  Home,
  Refrigerator,
  ChefHat,
  ShoppingCart,
  MapPin,
  WifiOff,
  Loader2,
  AlertTriangle,
  ExternalLink,
  CheckCircle2,
  X,
  ChevronDown,
  Building2,
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType, testFirestoreConnection } from '@/lib/firebase';
import {
  ensureUserAndHousehold,
  HOUSEHOLD_MEMORY_DOC_ID,
  setUserActiveHousehold,
  updateUserPersonalNotes,
} from '@/lib/household-service';
import { SESSION_INVALID_EVENT } from '@/lib/authorized-fetch';
import { getSectionFromPathname, SECTION_ROUTES } from '@/lib/routes';
import {
  CookingMealIntent,
  CookingModeRecipe,
  Household,
  HouseholdMemory,
  InventoryItem,
  MealRecord,
  PurchaseHistory,
  ShoppingItem,
  TomatitoHandoffContext,
  WeeklyMealPlan,
} from '@/lib/types';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { ErrorBoundary } from './ErrorBoundary';
import { AuthScreen } from './AuthScreen';
import type { AppSection } from './HomeView';
import { PWAInstallButton } from './PWAInstallButton';
import { TomatitoAvatar } from './TomatitoAvatar';
import type { VisionModalMode } from './VisionCaptureModal';

const OnboardingWizard = dynamic(
  () => import('./OnboardingWizard').then((m) => m.OnboardingWizard),
  { ssr: false }
);
const AssistantDrawer = dynamic(
  () => import('./AssistantDrawer').then((m) => m.AssistantDrawer),
  { ssr: false }
);
const VisionCaptureModal = dynamic(
  () => import('./VisionCaptureModal').then((m) => m.VisionCaptureModal),
  { ssr: false }
);
const WhatToCookModal = dynamic(
  () => import('./WhatToCookModal').then((m) => m.WhatToCookModal),
  { ssr: false }
);
const CookingModeModal = dynamic(
  () => import('./CookingModeModal').then((m) => m.CookingModeModal),
  { ssr: false }
);
import {
  dispatchExpiryNotification,
  syncInventoryToRemotePush,
} from '@/lib/expiry-notifications';
import { resolveItemExpiry } from '@/lib/shelf-life';

export interface AppShellContextValue {
  user: User;
  household: Household;
  households: Household[];
  switchingHousehold: boolean;
  personalNotes: string;
  switchHousehold: (targetId: string) => Promise<void>;
  savePersonalNotes: (notes: string) => Promise<void>;
  memory: HouseholdMemory | null;
  inventory: InventoryItem[];
  meals: MealRecord[];
  weeklyPlan: WeeklyMealPlan[];
  shoppingList: ShoppingItem[];
  purchaseHistory: PurchaseHistory[];
  mapsApiKey: string;
  pendingAction: string | null;
  clearPendingAction: () => void;
  navigateToSection: (section: AppSection, action?: string) => void;
  openAssistant: (initialPrompt?: string, handoffContext?: TomatitoHandoffContext) => void;
  openVisionModal: (mode: VisionModalMode) => void;
  openWhatToCook: (defaultIntent?: CookingMealIntent) => void;
  openCookingMode: (recipe: CookingModeRecipe) => void;
  notify: (msg: string) => void;
  markMapsQuotaExceeded: () => void;
}

const AppShellContext = createContext<AppShellContextValue | null>(null);

export function useAppShell(): AppShellContextValue {
  const ctx = useContext(AppShellContext);
  if (!ctx) {
    throw new Error('useAppShell debe utilizarse dentro de CasaEnOrdenApp.');
  }
  return ctx;
}

interface CasaEnOrdenAppProps {
  mapsApiKey: string;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{
  id: Exclude<AppSection, 'ajustes' | 'casas'>;
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  { id: 'inicio', href: SECTION_ROUTES.inicio, label: 'Inicio', icon: Home },
  { id: 'casa', href: SECTION_ROUTES.casa, label: 'Mi casa', icon: Refrigerator },
  { id: 'comidas', href: SECTION_ROUTES.comidas, label: 'Comidas', icon: ChefHat },
  { id: 'compra', href: SECTION_ROUTES.compra, label: 'Mi compra', icon: ShoppingCart },
  { id: 'cerca', href: SECTION_ROUTES.cerca, label: 'Cerca de mí', icon: MapPin },
];

const QUOTA_DOCS_URL =
  'https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors';

function getShortHouseLabel(hh: Household): string {
  if (hh.city && hh.city.trim()) return hh.city.trim();
  if (hh.id === 'home_madrid') return 'Madrid';
  if (hh.id === 'casa_principal') return 'Mutxamel';
  return hh.name.replace(/^Mi Casa\s*[·-]\s*/i, '').trim() || 'Mi Casa';
}

function CasaEnOrdenInner({ mapsApiKey, children }: CasaEnOrdenAppProps) {
  const isOnline = useOnlineStatus();
  const pathname = usePathname();
  const router = useRouter();
  const activeSection = getSectionFromPathname(pathname);

  const [authReady, setAuthReady] = useState(false);
  const [verifyingAccess, setVerifyingAccess] = useState(false);
  const [deniedMessage, setDeniedMessage] = useState('');
  const [user, setUser] = useState<User | null>(null);
  const [authorizedHouseholdIds, setAuthorizedHouseholdIds] = useState<string[]>([]);
  const [households, setHouseholds] = useState<Household[]>([]);
  const [household, setHousehold] = useState<Household | null>(null);
  const [switchingHousehold, setSwitchingHousehold] = useState(false);
  const [personalNotes, setPersonalNotes] = useState('');
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement | null>(null);

  // Real-time Firestore collections
  const [memory, setMemory] = useState<HouseholdMemory | null>(null);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [meals, setMeals] = useState<MealRecord[]>([]);
  const [weeklyPlan, setWeeklyPlan] = useState<WeeklyMealPlan[]>([]);
  const [shoppingList, setShoppingList] = useState<ShoppingItem[]>([]);
  const [purchaseHistory, setPurchaseHistory] = useState<PurchaseHistory[]>([]);

  // Shared navigation & UI state
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantInitialPrompt, setAssistantInitialPrompt] = useState<string | null>(null);
  const [assistantHandoffContext, setAssistantHandoffContext] =
    useState<TomatitoHandoffContext | null>(null);
  const [visionOpen, setVisionOpen] = useState(false);
  const [visionMode, setVisionMode] = useState<VisionModalMode>('photo');
  const [whatToCookOpen, setWhatToCookOpen] = useState(false);
  const [whatToCookIntent, setWhatToCookIntent] = useState<CookingMealIntent | null>(null);
  const [cookingRecipe, setCookingRecipe] = useState<CookingModeRecipe | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [avatarFailedUrl, setAvatarFailedUrl] = useState<string | null>(null);

  // Google Maps Demo Key Quota Defense (Case A)
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  const notify = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  const openAssistant = useCallback(
    (initialPrompt?: string, handoffContext?: TomatitoHandoffContext) => {
      if (handoffContext) {
        setAssistantHandoffContext(handoffContext);
      }
      if (typeof initialPrompt === 'string' && initialPrompt.trim()) {
        setAssistantInitialPrompt(initialPrompt.trim());
      }
      setAssistantOpen(true);
    },
    []
  );

  const openVisionModal = useCallback((mode: VisionModalMode) => {
    setVisionMode(mode);
    setVisionOpen(true);
  }, []);

  const openWhatToCook = useCallback((defaultIntent?: CookingMealIntent) => {
    setWhatToCookIntent(defaultIntent ?? null);
    setWhatToCookOpen(true);
  }, []);

  const openCookingMode = useCallback((recipe: CookingModeRecipe) => {
    setCookingRecipe(recipe);
  }, []);

  const markMapsQuotaExceeded = useCallback(() => {
    setMapsQuotaExceeded(true);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 4500);
    return () => clearTimeout(t);
  }, [toastMsg]);

  // Register native PWA Service Worker for Android/iOS standalone installability & offline shell
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloading = false;

    const handleControllerChange = () => {
      if (!hadController || reloading) return;
      reloading = true;
      window.location.reload();
    };

    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);
    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => reg.update().catch(() => {}))
      .catch((err) => {
        console.warn('No se pudo registrar el Service Worker PWA:', err);
      });

    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
    };
  }, []);

  // Global client-side Google Maps quota failure listener (Case A)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const triggerQuotaEvent = () => {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    };

    const handleQuotaEvent = () => {
      setMapsQuotaExceeded(true);
    };

    const win = window as unknown as { gm_authFailure?: () => void };
    const prevAuthFailure = win.gm_authFailure;
    win.gm_authFailure = () => {
      triggerQuotaEvent();
      prevAuthFailure?.();
    };

    const origConsoleError = console.error;
    console.error = (...args: unknown[]) => {
      const joined = args.map((a) => String(a ?? '')).join(' ');
      if (
        joined.includes('OverQuotaMapError') ||
        joined.includes('QuotaExceededError') ||
        joined.includes('OVER_QUERY_LIMIT')
      ) {
        triggerQuotaEvent();
      }
      origConsoleError(...args);
    };

    window.addEventListener('gmp-quota-exceeded', handleQuotaEvent);

    return () => {
      window.removeEventListener('gmp-quota-exceeded', handleQuotaEvent);
      win.gm_authFailure = prevAuthFailure;
      console.error = origConsoleError;
    };
  }, []);

  const resetPrivateState = useCallback(() => {
    setUser(null);
    setAuthorizedHouseholdIds([]);
    setHouseholds([]);
    setHousehold(null);
    setPersonalNotes('');
    setSwitcherOpen(false);
    setSwitchingHousehold(false);
    setMemory(null);
    setInventory([]);
    setMeals([]);
    setWeeklyPlan([]);
    setShoppingList([]);
    setPurchaseHistory([]);
  }, []);

  // Close home switcher popover on outside click or Escape
  useEffect(() => {
    if (!switcherOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(event.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSwitcherOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [switcherOpen]);

  // Revoke session immediately if any protected backend call reports 401/403
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleSessionInvalid = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail;
      resetPrivateState();
      setVerifyingAccess(false);
      setAuthReady(true);
      if (detail?.message) {
        setDeniedMessage(detail.message);
      }
    };
    window.addEventListener(SESSION_INVALID_EVENT, handleSessionInvalid);
    return () => window.removeEventListener(SESSION_INVALID_EVENT, handleSessionInvalid);
  }, [resetPrivateState]);

  const verifiedUidRef = useRef<string | null>(null);

  // Verify every Firebase session against server-side allowlist BEFORE touching Firestore
  useEffect(() => {
    let activeRunId = 0;

    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      const runId = ++activeRunId;

      if (!firebaseUser) {
        verifiedUidRef.current = null;
        resetPrivateState();
        setVerifyingAccess(false);
        setAuthReady(true);
        return;
      }

      const isAlreadyVerifiedUser = verifiedUidRef.current === firebaseUser.uid;
      if (!isAlreadyVerifiedUser) {
        setVerifyingAccess(true);
      }

      try {
        const verifyWithToken = async (forceRefresh: boolean) => {
          const idToken = await firebaseUser.getIdToken(forceRefresh);
          return fetch('/api/auth/verify', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${idToken}`,
            },
          });
        };

        let res = await verifyWithToken(false);
        if (runId !== activeRunId) return;

        // Retry once with a fresh token if the cached token was expired or revoked
        if (res.status === 401) {
          res = await verifyWithToken(true);
          if (runId !== activeRunId) return;
        }

        if (!res.ok) {
          let message =
            'Lo sentimos, esta aplicación es privada. Tu cuenta de Google no tiene permiso para acceder';
          try {
            const data = (await res.json()) as { error?: string };
            if (typeof data?.error === 'string' && data.error.trim()) {
              message = data.error;
            }
          } catch {
            // Keep default denial message
          }
          verifiedUidRef.current = null;
          setDeniedMessage(message);
          resetPrivateState();
          await signOut(auth).catch(() => {});
          setVerifyingAccess(false);
          setAuthReady(true);
          return;
        }

        let authorizedIds: string[] = [];
        try {
          const verifiedPayload = (await res.json()) as {
            authorizedHouseholds?: unknown;
          };
          if (Array.isArray(verifiedPayload.authorizedHouseholds)) {
            authorizedIds = verifiedPayload.authorizedHouseholds.filter(
              (id): id is string => typeof id === 'string' && id.trim().length > 0
            );
          }
        } catch {
          // Fallback handled inside ensureUserAndHousehold
        }

        verifiedUidRef.current = firebaseUser.uid;
        setDeniedMessage('');
        setAuthorizedHouseholdIds(authorizedIds);
        setUser(firebaseUser);
        setVerifyingAccess(false);
        setAuthReady(true);
        if (!isAlreadyVerifiedUser) {
          testFirestoreConnection();
        }
      } catch {
        if (runId !== activeRunId) return;
        verifiedUidRef.current = null;
        setDeniedMessage(
          'No se ha podido verificar tu permiso de acceso. Vuelve a intentarlo en unos segundos.'
        );
        resetPrivateState();
        await signOut(auth).catch(() => {});
        setVerifyingAccess(false);
        setAuthReady(true);
      }
    });

    return () => {
      activeRunId++;
      unsub();
    };
  }, [resetPrivateState]);

  // Initialize authorized household(s) ONLY after server verification succeeded
  const authHouseholdsKey = authorizedHouseholdIds.join(',');
  useEffect(() => {
    if (!user || verifyingAccess) return;
    let cancelled = false;
    const idsList = authHouseholdsKey ? authHouseholdsKey.split(',') : undefined;

    ensureUserAndHousehold(user.uid, user.displayName || '', user.email, idsList)
      .then(({ activeHousehold, households: loadedHouseholds, userProfile }) => {
        if (!cancelled) {
          setHouseholds(loadedHouseholds);
          setHousehold(activeHousehold);
          setPersonalNotes(userProfile.personalNotes || '');
        }
      })
      .catch(async () => {
        if (cancelled) return;
        setDeniedMessage(
          'Lo sentimos, esta aplicación es privada. Tu cuenta de Google no tiene permiso para acceder'
        );
        resetPrivateState();
        await signOut(auth).catch(() => {});
      });

    return () => {
      cancelled = true;
    };
  }, [user, verifyingAccess, authHouseholdsKey, resetPrivateState]);

  // Switch active household cleanly with full state/cache reset and Firestore persistence
  const switchHousehold = useCallback(
    async (targetId: string) => {
      if (!user || !household || targetId === household.id) {
        setSwitcherOpen(false);
        return;
      }
      const target = households.find((h) => h.id === targetId);
      if (!target) return;

      setSwitcherOpen(false);
      setSwitchingHousehold(true);

      // Clear previous home state & close active modals immediately so zero data leaks
      setMemory(null);
      setInventory([]);
      setMeals([]);
      setWeeklyPlan([]);
      setShoppingList([]);
      setPurchaseHistory([]);
      setAssistantOpen(false);
      setAssistantInitialPrompt(null);
      setAssistantHandoffContext(null);
      setVisionOpen(false);
      setWhatToCookOpen(false);
      setCookingRecipe(null);
      setPendingAction(null);

      setHousehold(target);

      try {
        await setUserActiveHousehold(user.uid, target.id);
        notify(`Ahora estás en ${target.name}.`);
      } catch {
        notify('Se ha cambiado la casa en esta sesión, pero revisa tu conexión para guardarla.');
      } finally {
        setSwitchingHousehold(false);
      }
    },
    [user, household, households, notify]
  );

  const savePersonalNotes = useCallback(
    async (notes: string) => {
      if (!user) return;
      await updateUserPersonalNotes(user.uid, notes);
      setPersonalNotes(notes.trim().slice(0, 600));
    },
    [user]
  );

  // Attach real-time Firestore listeners ONLY when verified and householdId is known
  const householdId = household?.id || null;
  const userId = user?.uid || null;

  useEffect(() => {
    if (!householdId || !userId || verifyingAccess) return;
    let cancelled = false;

    const unsubHousehold = onSnapshot(
      doc(db, 'households', householdId),
      (snap) => {
        if (cancelled || !snap.exists()) return;
        const updated = snap.data() as Household;
        setHousehold(updated);
        setHouseholds((prev) =>
          prev.some((h) => h.id === updated.id)
            ? prev.map((h) => (h.id === updated.id ? updated : h))
            : prev
        );
      },
      (err) => handleFirestoreError(err, OperationType.GET, `households/${householdId}`)
    );

    const makeSubQuery = (sub: string, maxDocs: number) =>
      query(
        collection(db, 'households', householdId, sub),
        where('householdId', '==', householdId),
        limit(maxDocs)
      );

    const unsubInventory = onSnapshot(
      makeSubQuery('inventory', 300),
      (snap) => {
        if (cancelled) return;
        setInventory(snap.docs.map((d) => d.data() as InventoryItem));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `households/${householdId}/inventory`)
    );

    const unsubMeals = onSnapshot(
      makeSubQuery('meals', 150),
      (snap) => {
        if (cancelled) return;
        setMeals(snap.docs.map((d) => d.data() as MealRecord));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `households/${householdId}/meals`)
    );

    const unsubPlan = onSnapshot(
      makeSubQuery('weeklyPlan', 150),
      (snap) => {
        if (cancelled) return;
        setWeeklyPlan(snap.docs.map((d) => d.data() as WeeklyMealPlan));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `households/${householdId}/weeklyPlan`)
    );

    const unsubShopping = onSnapshot(
      makeSubQuery('shoppingList', 300),
      (snap) => {
        if (cancelled) return;
        setShoppingList(snap.docs.map((d) => d.data() as ShoppingItem));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `households/${householdId}/shoppingList`)
    );

    const unsubPurchases = onSnapshot(
      makeSubQuery('purchaseHistory', 150),
      (snap) => {
        if (cancelled) return;
        setPurchaseHistory(snap.docs.map((d) => d.data() as PurchaseHistory));
      },
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `households/${householdId}/purchaseHistory`)
    );

    const unsubMemory = onSnapshot(
      doc(db, 'households', householdId, 'memory', HOUSEHOLD_MEMORY_DOC_ID),
      (snap) => {
        if (cancelled) return;
        setMemory(snap.exists() ? (snap.data() as HouseholdMemory) : null);
      },
      (err) =>
        handleFirestoreError(
          err,
          OperationType.GET,
          `households/${householdId}/memory/${HOUSEHOLD_MEMORY_DOC_ID}`
        )
    );

    return () => {
      cancelled = true;
      unsubHousehold();
      unsubInventory();
      unsubMeals();
      unsubPlan();
      unsubShopping();
      unsubPurchases();
      unsubMemory();
    };
  }, [householdId, userId, verifyingAccess]);

  // Automatic mobile PWA expiry check (deduplicated daily + refreshed when returning to the app)
  const inventoryExpiryKey = useMemo(
    () =>
      inventory
        .filter((i) => i.quantity > 0)
        .map((i) => {
          const resolved = resolveItemExpiry(i);
          if (resolved.expiryType === 'ninguna' || !resolved.expiryDate) return '';
          return `${i.id}:${resolved.expiryDate}:${i.quantity}`;
        })
        .filter(Boolean)
        .sort()
        .join('|'),
    [inventory]
  );

  const householdNameForAlerts = household?.name || 'Mi Casa';

  useEffect(() => {
    if (!householdId || !inventoryExpiryKey) return;
    const notifOpts = { householdId, householdName: householdNameForAlerts };
    void dispatchExpiryNotification(inventory, notifOpts);
    void syncInventoryToRemotePush(inventory, notifOpts);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void dispatchExpiryNotification(inventory, notifOpts);
        void syncInventoryToRemotePush(inventory, notifOpts);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
    // inventory is intentionally synced via the primitive inventoryExpiryKey to avoid noisy re-runs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [householdId, householdNameForAlerts, inventoryExpiryKey]);

  const navigateToSection = useCallback(
    (section: AppSection, action?: string) => {
      setPendingAction(action ?? null);
      const targetHref = SECTION_ROUTES[section];
      if (pathname !== targetHref) {
        router.push(targetHref);
      }
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [pathname, router]
  );

  const clearPendingAction = useCallback(() => {
    setPendingAction(null);
  }, []);

  const contextValue = useMemo<AppShellContextValue | null>(() => {
    if (!user || !household) return null;
    return {
      user,
      household,
      households,
      switchingHousehold,
      personalNotes,
      switchHousehold,
      savePersonalNotes,
      memory,
      inventory,
      meals,
      weeklyPlan,
      shoppingList,
      purchaseHistory,
      mapsApiKey,
      pendingAction,
      clearPendingAction,
      navigateToSection,
      openAssistant,
      openVisionModal,
      openWhatToCook,
      openCookingMode,
      notify,
      markMapsQuotaExceeded,
    };
  }, [
    user,
    household,
    households,
    switchingHousehold,
    personalNotes,
    switchHousehold,
    savePersonalNotes,
    memory,
    inventory,
    meals,
    weeklyPlan,
    shoppingList,
    purchaseHistory,
    mapsApiKey,
    pendingAction,
    clearPendingAction,
    navigateToSection,
    openAssistant,
    openVisionModal,
    openWhatToCook,
    openCookingMode,
    notify,
    markMapsQuotaExceeded,
  ]);

  const pendingShoppingCount = shoppingList.filter((s) => !s.purchased).length;

  const profilePhotoUrl = user?.photoURL || null;
  const showProfilePhoto = Boolean(profilePhotoUrl && avatarFailedUrl !== profilePhotoUrl);
  const userNameSource = (user?.displayName || household?.memberName || user?.email || 'U').trim();
  const userInitial = userNameSource.charAt(0).toUpperCase() || 'U';

  // Loading auth state, server allowlist check, or household bootstrap
  if (!authReady || verifyingAccess || (user && !household)) {
    return (
      <div className="min-h-[100dvh] bg-canvas flex flex-col items-center justify-center p-6 gap-4">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-soft text-brand">
          <Loader2 className="h-7 w-7 animate-spin" />
        </div>
        <p className="text-[15px] font-medium text-ink-secondary">
          {verifyingAccess ? 'Comprobando acceso privado...' : 'Abriendo tu casa...'}
        </p>
      </div>
    );
  }

  // Signed out or denied -> Private AuthScreen
  if (!user || !household || !contextValue) {
    return (
      <AuthScreen
        deniedMessage={deniedMessage}
        onClearDenied={() => setDeniedMessage('')}
      />
    );
  }

  return (
    <AppShellContext.Provider value={contextValue}>
      <div className="min-h-[100dvh] w-full max-w-full overflow-x-clip bg-canvas text-ink flex flex-col">
        {/* Always-Fixed Top Navigation Bar (3-Zone Contract) */}
        <header className="fixed top-0 inset-x-0 z-40 border-b border-line bg-surface/94 backdrop-blur-md shadow-[0_1px_8px_rgba(11,47,80,0.04)] pt-[env(safe-area-inset-top)]">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 h-[56px] md:h-[66px] flex items-center justify-between gap-4 lg:gap-8">
            {/* Zone 1: Brand + Multi-Home Switcher (shown ONLY for multi-home accounts) */}
            <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 shrink-0">
              <Link
                href={SECTION_ROUTES.inicio}
                onClick={() => setPendingAction(null)}
                className="flex items-center gap-2.5 text-left shrink-0 rounded-xl py-1 pr-1 transition-opacity hover:opacity-90"
              >
                <Image
                  src="/logo-mi-casa.jpg"
                  alt="Mi Casa"
                  width={36}
                  height={36}
                  referrerPolicy="no-referrer"
                  className="h-8 w-8 md:h-9 md:w-9 rounded-xl object-cover border border-line"
                />
                <span className="font-display text-base md:text-lg font-extrabold tracking-tight text-navy whitespace-nowrap shrink-0">
                  Mi Casa
                </span>
              </Link>

              {households.length > 1 && (
                <div ref={switcherRef} className="relative">
                  <button
                    type="button"
                    disabled={switchingHousehold}
                    onClick={() => setSwitcherOpen((open) => !open)}
                    aria-expanded={switcherOpen}
                    aria-haspopup="menu"
                    aria-label={`Casa activa: ${household.name}. Pulsar para cambiar de casa`}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-brand-line bg-brand-soft/70 px-2.5 sm:px-3 text-xs sm:text-sm font-bold text-brand-ink hover:bg-brand-soft transition-colors active:scale-[0.98] cursor-pointer whitespace-nowrap"
                  >
                    <MapPin className="h-3.5 w-3.5 text-brand shrink-0" />
                    <span className="max-w-[92px] sm:max-w-[130px] truncate">
                      {getShortHouseLabel(household)}
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 text-brand transition-transform ${
                        switcherOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {switcherOpen && (
                    <div
                      role="menu"
                      aria-label="Seleccionar casa"
                      className="absolute left-0 top-[calc(100%+8px)] z-50 w-72 rounded-2xl border border-line bg-surface p-2 shadow-[0_16px_40px_rgba(11,47,80,0.16)]"
                    >
                      <p className="px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-[0.06em] text-ink-muted">
                        ¿En qué casa estás?
                      </p>
                      <div className="space-y-1">
                        {households.map((home) => {
                          const isActive = home.id === household.id;
                          return (
                            <button
                              key={home.id}
                              type="button"
                              role="menuitemradio"
                              aria-checked={isActive}
                              onClick={() => void switchHousehold(home.id)}
                              className={`flex w-full items-start justify-between gap-2 rounded-xl px-3 py-2.5 text-left transition-colors cursor-pointer ${
                                isActive
                                  ? 'bg-brand-soft/80 text-brand-ink'
                                  : 'text-navy hover:bg-surface-muted'
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="text-sm font-bold truncate">{home.name}</p>
                                <p className="text-xs text-ink-muted truncate">
                                  {home.address || home.defaultLocation || home.city || ''}
                                </p>
                              </div>
                              {isActive && (
                                <CheckCircle2 className="h-4 w-4 text-brand shrink-0 mt-0.5" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                      <div className="mt-1.5 border-t border-line pt-1.5">
                        <Link
                          href={SECTION_ROUTES.casas}
                          onClick={() => setSwitcherOpen(false)}
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold text-brand hover:bg-brand-soft/50 transition-colors"
                        >
                          <Building2 className="h-3.5 w-3.5" />
                          <span>Ver y gestionar mis casas</span>
                        </Link>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Zone 2: Desktop 5 Main Sections (Clean Typographic Nav with Active Underline) */}
            {household.onboardingCompleted && (
              <nav aria-label="Navegación principal" className="hidden md:flex items-center gap-1 lg:gap-2">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = activeSection === item.id;
                  return (
                    <Link
                      key={item.id}
                      href={item.href}
                      onClick={() => setPendingAction(null)}
                      aria-current={active ? 'page' : undefined}
                      className={`relative inline-flex min-h-[44px] items-center gap-2 rounded-xl px-2.5 lg:px-3.5 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'text-brand'
                          : 'text-navy/75 hover:text-navy hover:bg-surface-muted/70'
                      }`}
                    >
                      <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-brand' : 'text-navy/55'}`} />
                      <span>{item.label}</span>
                      {item.id === 'compra' && pendingShoppingCount > 0 && (
                        <span className="text-xs font-bold tabular-nums text-brand">
                          ({pendingShoppingCount})
                        </span>
                      )}
                      {active && (
                        <motion.span
                          layoutId="desktop-nav-indicator"
                          transition={{ type: 'spring', stiffness: 440, damping: 34 }}
                          aria-hidden="true"
                          className="absolute inset-x-3 -bottom-[11px] h-[2.5px] rounded-full bg-brand"
                        />
                      )}
                    </Link>
                  );
                })}
              </nav>
            )}

            {/* Zone 3: PWA Install + User Profile / Settings Utility */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <PWAInstallButton variant="compact" />
              <Link
                href={SECTION_ROUTES.ajustes}
                onClick={() => setPendingAction(null)}
                aria-label="Ajustes de mi casa"
                title="Ajustes de mi casa"
                aria-current={activeSection === 'ajustes' ? 'page' : undefined}
                className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-xl px-1.5 sm:px-3 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  activeSection === 'ajustes'
                    ? 'bg-brand-soft text-brand-ink'
                    : 'text-ink-secondary hover:bg-surface-muted/80 hover:text-ink'
                }`}
              >
                {showProfilePhoto ? (
                  <Image
                    src={profilePhotoUrl!}
                    alt={userNameSource}
                    width={34}
                    height={34}
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarFailedUrl(profilePhotoUrl)}
                    className="h-8 w-8 sm:h-9 sm:w-9 rounded-full object-cover ring-2 ring-brand/20"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-brand text-sm font-bold text-white ring-2 ring-brand/15"
                  >
                    {userInitial}
                  </span>
                )}
                <span className="hidden lg:inline">Ajustes</span>
              </Link>
            </div>
          </div>
        </header>

        {/* Main Content Area (generous bottom clearance for mobile nav + Tomatito FAB) */}
        <main className="mx-auto w-full max-w-6xl min-w-0 flex-1 px-4 sm:px-6 pt-[76px] md:pt-[90px] pb-36 md:pb-14 overflow-x-clip">
          {/* Mandatory Google Maps Demo Key Quota Exceeded Banner (Case A) */}
          {mapsQuotaExceeded && (
            <div
              role="alert"
              className="mb-6 rounded-2xl bg-warning-soft border border-warning-line px-4 py-3.5 text-warning-ink"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 text-sm font-medium">
                  <AlertTriangle className="h-5 w-5 shrink-0 text-warning mt-0.5" />
                  <span>
                    Se ha alcanzado el límite de uso temporal de Google Maps Platform en esta clave de demostración. Para seguir usando el mapa sin interrupciones, conecta tu propia clave en Google Cloud.
                  </span>
                </div>
                <a
                  href={QUOTA_DOCS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-warning-ink px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90 whitespace-nowrap shrink-0 transition-opacity"
                >
                  Ver instrucciones
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          )}

          {/* Offline Banner */}
          {!isOnline && (
            <div
              role="status"
              className="mb-6 rounded-2xl bg-tomatito text-white px-4 py-3 text-sm font-medium"
            >
              <div className="flex items-center justify-center gap-2.5 text-center">
                <WifiOff className="h-4 w-4 shrink-0 text-brand-line" />
                <span>
                  Sin conexión · Mostrando tus datos guardados. Los cambios se sincronizarán cuando vuelva internet.
                </span>
              </div>
            </div>
          )}

          {!household.onboardingCompleted ? (
            <OnboardingWizard
              key={`onboarding-${household.id}`}
              household={household}
              onFinish={() => {
                notify('¡Listo! Ya puedes empezar a organizar tu casa.');
              }}
            />
          ) : (
            <motion.div
              key={`${pathname}-${household.id}`}
              initial={{ opacity: 0.88, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
            >
              {children}
            </motion.div>
          )}
        </main>

        {/* Floating "Tomatito" Quick Access Circular Button */}
        {household.onboardingCompleted && !assistantOpen && (
          <motion.button
            type="button"
            onClick={() => setAssistantOpen(true)}
            whileHover={{ scale: 1.07 }}
            whileTap={{ scale: 0.91 }}
            transition={{ type: 'spring', stiffness: 420, damping: 24 }}
            aria-label="Abrir Tomatito"
            title="Preguntar a Tomatito"
            className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-4 md:bottom-6 md:right-6 z-40 inline-flex h-16 w-16 aspect-square shrink-0 overflow-hidden items-center justify-center rounded-full bg-navy p-1.5 shadow-[0_10px_28px_rgba(11,47,80,0.28)] ring-2 ring-surface hover:bg-navy-hover transition-colors duration-150 cursor-pointer"
          >
            <TomatitoAvatar size={52} withBackground={false} />
          </motion.button>
        )}

        {/* Always-Fixed Mobile Bottom Navigation Bar (5 Main Sections, 64px + safe-area) */}
        {household.onboardingCompleted && (
          <nav
            aria-label="Navegación inferior"
            className="md:hidden fixed bottom-0 inset-x-0 z-40 min-h-[68px] pb-[env(safe-area-inset-bottom)] border-t border-line/85 bg-surface/98 backdrop-blur-md shadow-[0_-4px_18px_rgba(11,47,80,0.06)]"
          >
            <div className="grid grid-cols-5 h-[68px] px-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <Link
                    key={item.id}
                    href={item.href}
                    onClick={() => setPendingAction(null)}
                    aria-current={active ? 'page' : undefined}
                    className={`relative flex flex-col items-center justify-center gap-1 px-1 text-[11px] font-semibold transition-colors select-none active:scale-[0.95] ${
                      active ? 'text-brand font-bold' : 'text-ink-muted hover:text-navy'
                    }`}
                  >
                    <div
                      className={`relative flex h-8 w-12 items-center justify-center rounded-full transition-colors ${
                        active ? 'bg-brand-soft/80 text-brand' : 'bg-transparent'
                      }`}
                    >
                      <Icon className="h-5 w-5" strokeWidth={active ? 2.3 : 1.85} />
                      {item.id === 'compra' && pendingShoppingCount > 0 && (
                        <span className="absolute -top-0.5 right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-brand px-1 text-[10px] font-bold text-white tabular-nums shadow-sm">
                          {pendingShoppingCount > 9 ? '9+' : pendingShoppingCount}
                        </span>
                      )}
                    </div>
                    <span className="truncate max-w-full leading-none">{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </nav>
        )}

        {/* Tomatito Conversational Assistant Drawer (keyed by household.id for strict isolation) */}
        {assistantOpen && (
          <AssistantDrawer
            key={`assistant-${household.id}`}
            open={assistantOpen}
            onClose={() => setAssistantOpen(false)}
            household={household}
            uid={user.uid}
            memory={memory}
            personalNotes={personalNotes}
            inventory={inventory}
            shoppingList={shoppingList}
            meals={meals}
            weeklyPlan={weeklyPlan}
            purchaseHistory={purchaseHistory}
            onNavigate={navigateToSection}
            onOpenVision={openVisionModal}
            onOpenWhatToCook={openWhatToCook}
            onStartCooking={openCookingMode}
            onNotify={notify}
            initialPrompt={assistantInitialPrompt}
            handoffContext={assistantHandoffContext}
            onInitialPromptConsumed={() => setAssistantInitialPrompt(null)}
          />
        )}

        {/* Star Feature: "¿Qué puedo cocinar?" Multi-Photo Healthy Recipe Flow */}
        {whatToCookOpen && (
          <WhatToCookModal
            key={`wtc-${household.id}`}
            open={whatToCookOpen}
            defaultIntent={whatToCookIntent}
            household={household}
            uid={user.uid}
            memory={memory}
            inventory={inventory}
            meals={meals}
            shoppingList={shoppingList}
            onClose={() => setWhatToCookOpen(false)}
            onStartCooking={openCookingMode}
            onHandoffToTomatito={(prompt, context) => openAssistant(prompt, context)}
            onNotify={notify}
          />
        )}

        {/* Step-by-Step Guided Cooking Mode ("Vamos a cocinar") */}
        {cookingRecipe && (
          <CookingModeModal
            key={`cook-${household.id}`}
            open={Boolean(cookingRecipe)}
            recipe={cookingRecipe}
            household={household}
            uid={user.uid}
            inventory={inventory}
            onClose={() => setCookingRecipe(null)}
            onNotify={notify}
          />
        )}

        {/* Vision Photo & Ticket Reader Modal */}
        {visionOpen && (
          <VisionCaptureModal
            key={`vision-${household.id}`}
            open={visionOpen}
            mode={visionMode}
            household={household}
            uid={user.uid}
            inventory={inventory}
            onClose={() => setVisionOpen(false)}
            onModeChange={setVisionMode}
            onSaved={(msg) => notify(msg)}
          />
        )}

        {/* Accessible Toast Feedback */}
        <AnimatePresence>
          {toastMsg && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              role="status"
              className="fixed bottom-24 left-1/2 -translate-x-1/2 md:bottom-6 z-50 w-[calc(100%-2rem)] max-w-md rounded-2xl bg-ink text-white px-4 py-3.5 shadow-[0_12px_32px_rgba(19,35,27,0.28)] flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 text-sm font-medium">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-brand-line" />
                <span>{toastMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => setToastMsg(null)}
                aria-label="Cerrar aviso"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg hover:bg-white/12 transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </AppShellContext.Provider>
  );
}

export function CasaEnOrdenApp({ mapsApiKey, children }: CasaEnOrdenAppProps) {
  return (
    <ErrorBoundary>
      <CasaEnOrdenInner mapsApiKey={mapsApiKey}>{children}</CasaEnOrdenInner>
    </ErrorBoundary>
  );
}
