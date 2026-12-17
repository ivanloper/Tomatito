'use client';

import React, { useState } from 'react';
import { ArrowRight, ArrowLeft, Check, Users, Heart, MapPin, User } from 'lucide-react';
import { Household } from '@/lib/types';
import { updateHouseholdSettings } from '@/lib/household-service';
import {
  Button,
  FieldInput,
  FieldLabel,
  QuantityStepper,
  StatusBanner,
  SurfaceCard,
} from './ui/primitives';

interface OnboardingWizardProps {
  household: Household;
  onFinish: () => void;
}

export function OnboardingWizard({ household, onFinish }: OnboardingWizardProps) {
  const [step, setStep] = useState(0);
  const [memberName, setMemberName] = useState(household.memberName || '');
  const [peopleCount, setPeopleCount] = useState(household.peopleCount || 2);
  const [dietaryPreferences, setDietaryPreferences] = useState(household.dietaryPreferences || '');
  const [allergies, setAllergies] = useState(household.allergies || '');
  const [dislikedFoods, setDislikedFoods] = useState(household.dislikedFoods || '');
  const [defaultLocation, setDefaultLocation] = useState(household.defaultLocation || '');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const totalSteps = 4;

  const handleComplete = async () => {
    setSaving(true);
    setErrorMsg('');
    try {
      const cleanName = memberName.trim();
      await updateHouseholdSettings(household.id, {
        memberName: cleanName,
        name: cleanName ? `Casa de ${cleanName}` : household.name,
        peopleCount,
        dietaryPreferences,
        allergies,
        dislikedFoods,
        defaultLocation,
        onboardingCompleted: true,
      });
      onFinish();
    } catch {
      setErrorMsg('No se pudieron guardar los ajustes ahora mismo. Comprueba tu conexión e inténtalo de nuevo.');
    } finally {
      setSaving(false);
    }
  };

  const handleSkipAll = async () => {
    setSaving(true);
    setErrorMsg('');
    try {
      await updateHouseholdSettings(household.id, {
        onboardingCompleted: true,
      });
      onFinish();
    } catch {
      setErrorMsg('No se pudo continuar ahora mismo. Comprueba tu conexión e inténtalo de nuevo.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl py-4 sm:py-8">
      <SurfaceCard padding="lg" className="rounded-3xl space-y-7">
        <div className="space-y-4 pb-6 border-b border-line-subtle">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-brand tabular-nums">
                Paso {step + 1} de {totalSteps}
              </p>
              <h1 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-ink">
                Vamos a preparar tu casa
              </h1>
            </div>
            <Button
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={handleSkipAll}
            >
              Completar más tarde
            </Button>
          </div>

          {/* 4-segment visual step indicator */}
          <div className="grid grid-cols-4 gap-2" aria-hidden="true">
            {Array.from({ length: totalSteps }).map((_, idx) => (
              <div
                key={idx}
                className={`h-1.5 rounded-full transition-colors duration-200 ${
                  idx <= step ? 'bg-brand' : 'bg-surface-muted'
                }`}
              />
            ))}
          </div>
        </div>

        {errorMsg && <StatusBanner tone="danger">{errorMsg}</StatusBanner>}

        <div className="min-h-[220px]">
          {step === 0 && (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
                  <User className="h-5 w-5" />
                </div>
                <h2 className="font-display text-xl font-bold text-ink">¿Cómo te llamas?</h2>
              </div>
              <p className="text-[15px] text-ink-secondary">
                Lo usaremos para saludarte al entrar y personalizar tu hogar.
              </p>
              <FieldInput
                type="text"
                value={memberName}
                onChange={(e) => setMemberName(e.target.value)}
                maxLength={80}
                placeholder="Por ejemplo: Carmen, María, Antonio..."
                className="min-h-[52px] text-base"
              />
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
                  <Users className="h-5 w-5" />
                </div>
                <h2 className="font-display text-xl font-bold text-ink">
                  ¿Cuántas personas vivís en casa?
                </h2>
              </div>
              <p className="text-[15px] text-ink-secondary">
                Así calcularemos mejor las raciones de las recetas y del menú semanal.
              </p>
              <div className="flex items-center gap-4 pt-2">
                <QuantityStepper
                  value={peopleCount}
                  unitLabel={peopleCount === 1 ? 'persona' : 'personas'}
                  onDecrement={() => setPeopleCount((c) => Math.max(1, c - 1))}
                  onIncrement={() => setPeopleCount((c) => Math.min(20, c + 1))}
                  decrementLabel="Restar una persona"
                  incrementLabel="Sumar una persona"
                  accentIncrement
                  size="lg"
                />
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
                  <Heart className="h-5 w-5" />
                </div>
                <h2 className="font-display text-xl font-bold text-ink">
                  Gustos, alergias y preferencias
                </h2>
              </div>
              <p className="text-[15px] text-ink-secondary">
                Todo esto es opcional. Si dejas algún campo vacío, podrás rellenarlo cuando quieras en Ajustes.
              </p>
              <div className="space-y-4">
                <div>
                  <FieldLabel>Preferencias de comida</FieldLabel>
                  <FieldInput
                    type="text"
                    value={dietaryPreferences}
                    onChange={(e) => setDietaryPreferences(e.target.value)}
                    maxLength={500}
                    placeholder="Ej: Cocina casera mediterránea, poca sal, platos rápidos..."
                  />
                </div>
                <div>
                  <FieldLabel>Alergias o intolerancias</FieldLabel>
                  <FieldInput
                    type="text"
                    value={allergies}
                    onChange={(e) => setAllergies(e.target.value)}
                    maxLength={500}
                    placeholder="Ej: Sin lactosa, celíaco, alergia a frutos secos..."
                  />
                </div>
                <div>
                  <FieldLabel>Alimentos que no os gustan</FieldLabel>
                  <FieldInput
                    type="text"
                    value={dislikedFoods}
                    onChange={(e) => setDislikedFoods(e.target.value)}
                    maxLength={500}
                    placeholder="Ej: Coliflor, hígado, picante..."
                  />
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
                  <MapPin className="h-5 w-5" />
                </div>
                <h2 className="font-display text-xl font-bold text-ink">
                  ¿En qué población o código postal buscas supermercados?
                </h2>
              </div>
              <p className="text-[15px] text-ink-secondary">
                Es solo una referencia de texto para ayudarte en «Cerca de mí». Nunca guardamos tu ubicación GPS precisa de forma permanente.
              </p>
              <FieldInput
                type="text"
                value={defaultLocation}
                onChange={(e) => setDefaultLocation(e.target.value)}
                maxLength={120}
                placeholder="Ej: Alcalá de Henares, 28801 o Valencia"
                className="min-h-[52px] text-base"
              />
            </div>
          )}
        </div>

        <div className="pt-6 border-t border-line-subtle flex flex-wrap items-center justify-between gap-3">
          {step > 0 ? (
            <Button variant="secondary" onClick={() => setStep((s) => s - 1)}>
              <ArrowLeft className="h-4 w-4" />
              <span>Anterior</span>
            </Button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2.5">
            {step < totalSteps - 1 ? (
              <>
                <Button variant="ghost" onClick={() => setStep((s) => s + 1)}>
                  Saltar
                </Button>
                <Button variant="primary" onClick={() => setStep((s) => s + 1)}>
                  <span>Siguiente</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </>
            ) : (
              <Button variant="primary" size="lg" disabled={saving} onClick={handleComplete}>
                <Check className="h-5 w-5" />
                <span>{saving ? 'Guardando...' : 'Empezar a usar mi casa'}</span>
              </Button>
            )}
          </div>
        </div>
      </SurfaceCard>
    </div>
  );
}
