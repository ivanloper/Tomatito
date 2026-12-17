'use client';

import React, { useState } from 'react';

interface TomatitoAvatarProps {
  size?: number;
  className?: string;
  alt?: string;
  /** Renders a high-contrast deep navy circular badge so both the red tomato and white chef hat pop clearly. */
  withBackground?: boolean;
}

/**
 * Renders the official Tomatito mascot using `/chef-tomate.svg` as primary asset,
 * falling back cleanly to the appropriate resolution PNG if needed.
 */
export function TomatitoAvatar({
  size = 40,
  className = '',
  alt = 'Tomatito, tu ayudante inteligente de cocina y hogar',
  withBackground = true,
}: TomatitoAvatarProps) {
  const [fallbackPng, setFallbackPng] = useState(false);

  const pngSrc =
    size <= 96
      ? '/chef-tomate-96.png'
      : size <= 256
        ? '/chef-tomate-256.png'
        : '/chef-tomate-512.png';

  const img = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={fallbackPng ? pngSrc : '/chef-tomate.svg'}
      alt={alt}
      width={size}
      height={size}
      onError={() => {
        if (!fallbackPng) setFallbackPng(true);
      }}
      className="h-full w-full object-contain select-none"
    />
  );

  if (!withBackground) {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center ${className}`}
        style={{ width: size, height: size }}
      >
        {img}
      </span>
    );
  }

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-tomatito p-1 shadow-xs ${className}`}
      style={{ width: size, height: size }}
    >
      {img}
    </span>
  );
}
