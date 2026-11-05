'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

type FadeContentProps = {
  children: ReactNode;
  className?: string;
  threshold?: number;
  duration?: number;
  blur?: boolean;
};

// Adapted from React Bits FadeContent: https://reactbits.dev/animations/fade-content
export default function FadeContent({
  children,
  className,
  threshold = 0.15,
  duration = 700,
  blur = true,
}: FadeContentProps) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const element = contentRef.current;
    const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');

    if (!element || motionPreference.matches || !('IntersectionObserver' in window)) {
      setVisible(true);
      return;
    }

    setVisible(false);
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold },
    );

    observer.observe(element);
    const showForReducedMotion = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setVisible(true);
        observer.disconnect();
      }
    };
    motionPreference.addEventListener('change', showForReducedMotion);

    return () => {
      observer.disconnect();
      motionPreference.removeEventListener('change', showForReducedMotion);
    };
  }, [threshold]);

  return (
    <div
      ref={contentRef}
      className={className}
      style={{
        opacity: visible ? 1 : 0,
        filter: blur && !visible ? 'blur(8px)' : 'blur(0)',
        transition: `opacity ${duration}ms ease, filter ${duration}ms ease`,
      }}
    >
      {children}
    </div>
  );
}
