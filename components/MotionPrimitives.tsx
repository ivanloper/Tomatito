'use client';

import React, { useEffect, useRef } from 'react';
import { animate } from 'animejs';
import { motion, useMotionValue, useSpring, useTransform } from 'motion/react';

/**
 * Smoothly interpolated numeric counter powered by Anime.js v5 (inspired by Ola + Anime.js).
 * Mutates the DOM node directly so counters glide at 60fps with zero extra React re-renders.
 */
export function AnimatedCounter({
  value,
  suffix = '',
  className = '',
}: {
  value: number;
  suffix?: string;
  className?: string;
}) {
  const spanRef = useRef<HTMLSpanElement | null>(null);
  const currentRef = useRef<{ val: number }>({ val: value });

  useEffect(() => {
    const el = spanRef.current;
    if (!el) return;
    const target = Number.isFinite(value) ? value : 0;

    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      currentRef.current.val = target;
      el.textContent = `${Math.round(target)}${suffix}`;
      return;
    }

    const anim = animate(currentRef.current, {
      val: target,
      duration: 620,
      ease: 'outExpo',
      onUpdate: () => {
        if (spanRef.current) {
          spanRef.current.textContent = `${Math.round(currentRef.current.val)}${suffix}`;
        }
      },
    });

    return () => {
      anim.pause();
    };
  }, [value, suffix]);

  return (
    <span ref={spanRef} className={`tabular-nums ${className}`}>
      {Math.round(value)}
      {suffix}
    </span>
  );
}

/**
 * Yuka-inspired animated freshness score gauge (0..100) animated with Anime.js v5.
 * Gives an instant, scannable health readout of the user's fridge & pantry.
 */
export function FreshnessScoreRing({
  score,
  label,
  size = 68,
}: {
  score: number;
  label: string;
  size?: number;
}) {
  const circleRef = useRef<SVGCircleElement | null>(null);
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const strokeWidth = 6.5;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  const tone =
    clamped >= 80
      ? { stroke: '#0F6B4A', dot: 'bg-[#0F6B4A]', text: 'text-brand' }
      : clamped >= 55
        ? { stroke: '#1E8A5E', dot: 'bg-[#1E8A5E]', text: 'text-success' }
        : clamped >= 30
          ? { stroke: '#C27803', dot: 'bg-[#C27803]', text: 'text-warning' }
          : { stroke: '#C83232', dot: 'bg-[#C83232]', text: 'text-danger' };

  useEffect(() => {
    const circle = circleRef.current;
    if (!circle) return;
    const targetOffset = circumference * (1 - clamped / 100);

    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      circle.style.strokeDashoffset = String(targetOffset);
      return;
    }

    const anim = animate(circle, {
      strokeDashoffset: [circumference, targetOffset],
      duration: 850,
      ease: 'outExpo',
    });

    return () => {
      anim.pause();
    };
  }, [clamped, circumference]);

  return (
    <div className="inline-flex items-center gap-3">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90"
          aria-hidden="true"
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="#E4EAE5"
            strokeWidth={strokeWidth}
          />
          <circle
            ref={circleRef}
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={tone.stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
          <AnimatedCounter
            value={clamped}
            className="font-display text-lg font-extrabold text-navy"
          />
          <span className="text-[10px] font-semibold text-ink-muted">/100</span>
        </div>
      </div>

      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${tone.dot}`} aria-hidden="true" />
          <span className={`font-display text-sm font-extrabold ${tone.text}`}>{label}</span>
        </div>
        <p className="text-xs text-ink-secondary leading-snug mt-0.5">
          Estado de tu despensa hoy
        </p>
      </div>
    </div>
  );
}

/**
 * Tactile 3D-tilt action card powered by Motion spring physics.
 * Designed for the consumer food-app 2×2 Home hub: crisp press bounce on touch,
 * gentle perspective depth on hover, zero layout shift.
 */
export function TiltActionTile({
  children,
  onClick,
  delay = 0,
  className = '',
  ariaLabel,
}: {
  children: React.ReactNode;
  onClick: () => void;
  delay?: number;
  className?: string;
  ariaLabel?: string;
}) {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const rotateX = useSpring(useTransform(y, [-0.5, 0.5], [4.5, -4.5]), {
    stiffness: 280,
    damping: 26,
  });
  const rotateY = useSpring(useTransform(x, [-0.5, 0.5], [-4.5, 4.5]), {
    stiffness: 280,
    damping: 26,
  });

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType !== 'mouse') return;
    const rect = e.currentTarget.getBoundingClientRect();
    x.set((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5);
    y.set((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5);
  };

  const handlePointerLeave = () => {
    x.set(0);
    y.set(0);
  };

  return (
    <motion.button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      initial={{ opacity: 0, y: 14, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{
        type: 'spring',
        stiffness: 340,
        damping: 28,
        delay,
      }}
      whileTap={{ scale: 0.965 }}
      style={{
        rotateX,
        rotateY,
        transformPerspective: 900,
      }}
      className={`text-left cursor-pointer will-change-transform ${className}`}
    >
      {children}
    </motion.button>
  );
}
