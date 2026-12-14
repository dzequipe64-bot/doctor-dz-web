'use client';

import { useEffect } from 'react';

export default function LandingMotion() {
  useEffect(() => {
    const page = document.querySelector<HTMLElement>('[data-landing-page]');
    const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
    // Visitors who asked for less motion see a still frame.
    if (motionPreference.matches) document.querySelector<HTMLVideoElement>('.cx-hero-video')?.pause();

    if (!page || motionPreference.matches) return;

    let disposed = false;
    let destroyMotion = () => {};

    const initializeMotion = async () => {
      const [{ gsap }, { ScrollTrigger }, { default: Lenis }] = await Promise.all([
        import('gsap'),
        import('gsap/ScrollTrigger'),
        import('lenis'),
      ]);

      if (disposed || motionPreference.matches) return;

      gsap.registerPlugin(ScrollTrigger);
      const context = gsap.context(() => {
        const heroItems = page.querySelectorAll('[data-motion="hero-copy"] > :not(h1)');
        const heroLines = page.querySelectorAll('[data-motion="hero-line"]');

        // Title card: each headline line rises out of its own mask, like opening credits.
        gsap.fromTo(
          heroLines,
          { yPercent: 105, autoAlpha: 0 },
          { yPercent: 0, autoAlpha: 1, duration: 1.4, stagger: 0.22, delay: 0.35, ease: 'expo.out' },
        );
        gsap.fromTo(
          heroItems,
          { autoAlpha: 0, y: 14 },
          { autoAlpha: 1, y: 0, duration: 1, stagger: 0.12, delay: 0.2, ease: 'power3.out' },
        );
        gsap.fromTo(
          '[data-motion="hero-visual"]',
          { autoAlpha: 0, y: 24 },
          { autoAlpha: 1, y: 0, duration: 1.2, delay: 1.1, ease: 'power3.out' },
        );

        // Slow scroll-linked parallax on photographic frames.
        page.querySelectorAll<HTMLElement>('[data-parallax]').forEach((element) => {
          const isHero = element.dataset.parallax === 'hero';
          gsap.fromTo(
            element,
            { yPercent: isHero ? 0 : -6 },
            {
              yPercent: isHero ? 14 : 6,
              ease: 'none',
              scrollTrigger: {
                trigger: element.parentElement ?? element,
                start: isHero ? 'top top' : 'top bottom',
                end: 'bottom top',
                scrub: true,
              },
            },
          );
        });

        page.querySelectorAll<HTMLElement>('[data-motion="reveal"]').forEach((element) => {
          gsap.fromTo(
            element,
            { autoAlpha: 0, y: 18 },
            {
              autoAlpha: 1,
              y: 0,
              duration: 0.65,
              ease: 'power2.out',
              scrollTrigger: { trigger: element, start: 'top 88%', once: true },
            },
          );
        });

        page.querySelectorAll<HTMLElement>('[data-motion="reveal-group"]').forEach((group) => {
          gsap.fromTo(
            group.children,
            { autoAlpha: 0, y: 16 },
            {
              autoAlpha: 1,
              y: 0,
              duration: 0.55,
              stagger: 0.1,
              ease: 'power2.out',
              scrollTrigger: { trigger: group, start: 'top 88%', once: true },
            },
          );
        });
      }, page);

      const lenis = new Lenis({
        autoRaf: false,
        anchors: true,
        smoothWheel: true,
        prevent: (node) => Boolean(node.closest('[data-lenis-prevent]')),
      });
      const updateScrollTrigger = () => ScrollTrigger.update();
      let frame = 0;
      const animateScroll = (time: number) => {
        lenis.raf(time);
        frame = window.requestAnimationFrame(animateScroll);
      };

      lenis.on('scroll', updateScrollTrigger);
      frame = window.requestAnimationFrame(animateScroll);

      destroyMotion = () => {
        window.cancelAnimationFrame(frame);
        lenis.off('scroll', updateScrollTrigger);
        lenis.destroy();
        context.revert();
        ScrollTrigger.refresh();
      };
    };

    void initializeMotion().catch(() => {
      // Keep the static page fully visible if browser animation setup is unavailable.
    });

    const stopForReducedMotion = (event: MediaQueryListEvent) => {
      if (event.matches) {
        destroyMotion();
        destroyMotion = () => {};
      } else if (!disposed) {
        void initializeMotion();
      }
    };
    motionPreference.addEventListener('change', stopForReducedMotion);

    return () => {
      disposed = true;
      motionPreference.removeEventListener('change', stopForReducedMotion);
      destroyMotion();
    };
  }, []);

  return null;
}
