'use client';

import React from 'react';
import { useAppShell } from './CasaEnOrdenApp';
import { HomeView } from './HomeView';
import { InventoryView } from './InventoryView';
import { MealsView } from './MealsView';
import { ShoppingView } from './ShoppingView';
import { NearbySupermarketsView } from './NearbySupermarketsView';
import { SettingsView } from './SettingsView';
import { MyHomesView } from './MyHomesView';

export function HomeSectionClient() {
  const {
    user,
    household,
    memory,
    inventory,
    meals,
    shoppingList,
    weeklyPlan,
    purchaseHistory,
    navigateToSection,
    openAssistant,
    openVisionModal,
    openWhatToCook,
    openCookingMode,
    notify,
  } = useAppShell();

  return (
    <HomeView
      household={household}
      uid={user.uid}
      memory={memory}
      inventory={inventory}
      meals={meals}
      shoppingList={shoppingList}
      weeklyPlan={weeklyPlan}
      purchaseHistory={purchaseHistory}
      onNavigate={navigateToSection}
      onOpenAssistant={openAssistant}
      onOpenVision={openVisionModal}
      onOpenWhatToCook={openWhatToCook}
      onStartCooking={openCookingMode}
      onNotify={notify}
    />
  );
}

export function MiCasaSectionClient() {
  const {
    household,
    user,
    inventory,
    shoppingList,
    pendingAction,
    clearPendingAction,
    openVisionModal,
    openAssistant,
    openWhatToCook,
    notify,
  } = useAppShell();

  return (
    <InventoryView
      household={household}
      uid={user.uid}
      inventory={inventory}
      shoppingList={shoppingList}
      initialAction={pendingAction}
      onActionHandled={clearPendingAction}
      onOpenPhotoCapture={() => openVisionModal('photo')}
      onOpenWhatToCook={openWhatToCook}
      onOpenAssistant={openAssistant}
      onNotify={notify}
    />
  );
}

export function ComidasSectionClient() {
  const {
    household,
    user,
    memory,
    inventory,
    meals,
    weeklyPlan,
    shoppingList,
    pendingAction,
    clearPendingAction,
    openWhatToCook,
    openCookingMode,
    notify,
  } = useAppShell();

  return (
    <MealsView
      household={household}
      uid={user.uid}
      memory={memory}
      inventory={inventory}
      meals={meals}
      weeklyPlan={weeklyPlan}
      shoppingList={shoppingList}
      initialAction={pendingAction}
      onActionHandled={clearPendingAction}
      onOpenWhatToCook={openWhatToCook}
      onStartCooking={openCookingMode}
      onNotify={notify}
    />
  );
}

export function MiCompraSectionClient() {
  const {
    household,
    user,
    inventory,
    shoppingList,
    purchaseHistory,
    openVisionModal,
    notify,
  } = useAppShell();

  return (
    <ShoppingView
      household={household}
      uid={user.uid}
      inventory={inventory}
      shoppingList={shoppingList}
      purchaseHistory={purchaseHistory}
      onOpenTicketReader={() => openVisionModal('ticket')}
      onNotify={notify}
    />
  );
}

export function CercaDeMiSectionClient() {
  const { household, mapsApiKey, markMapsQuotaExceeded } = useAppShell();

  return (
    <NearbySupermarketsView
      household={household}
      mapsApiKey={mapsApiKey}
      onQuotaExceeded={markMapsQuotaExceeded}
    />
  );
}

export function AjustesSectionClient() {
  const {
    household,
    households,
    switchingHousehold,
    personalNotes,
    switchHousehold,
    savePersonalNotes,
    navigateToSection,
    user,
    memory,
    inventory,
    meals,
    shoppingList,
    weeklyPlan,
    purchaseHistory,
    notify,
  } = useAppShell();

  return (
    <SettingsView
      household={household}
      households={households}
      switchingHousehold={switchingHousehold}
      personalNotes={personalNotes}
      onSwitchHousehold={switchHousehold}
      onSavePersonalNotes={savePersonalNotes}
      onNavigate={navigateToSection}
      uid={user.uid}
      userEmail={user.email || ''}
      memory={memory}
      inventory={inventory}
      meals={meals}
      shoppingList={shoppingList}
      weeklyPlan={weeklyPlan}
      purchaseHistory={purchaseHistory}
      onNotify={notify}
    />
  );
}

export function MisCasasSectionClient() {
  const {
    household,
    households,
    switchingHousehold,
    inventory,
    shoppingList,
    weeklyPlan,
    switchHousehold,
    navigateToSection,
  } = useAppShell();

  return (
    <MyHomesView
      households={households}
      activeHousehold={household}
      switchingHousehold={switchingHousehold}
      inventoryCount={inventory.filter((i) => i.quantity > 0).length}
      pendingShoppingCount={shoppingList.filter((s) => !s.purchased).length}
      plannedMealsCount={weeklyPlan.filter((p) => p.status !== 'cocinado').length}
      onSwitchHousehold={switchHousehold}
      onNavigate={navigateToSection}
    />
  );
}
