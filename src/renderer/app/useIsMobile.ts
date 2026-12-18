import { useEffect, useState } from 'react';

const MOBILE_QUERY = '(max-width: 768px)';

function checkMobile(): boolean {
  if (typeof window === 'undefined') return false;
  const plat = document.documentElement.dataset.platform;
  if (plat === 'android' || plat === 'ios') return true;
  return window.matchMedia(MOBILE_QUERY).matches;
}

/**
 * True when running on a native mobile platform (`android` / `ios`) or a
 * compact viewport (`<= 768px`), switching shell chrome to 5-tab mobile layout.
 */
export function useIsMobile(): boolean {
  const [mobile, setMobile] = useState<boolean>(checkMobile);

  useEffect(() => {
    const mq = window.matchMedia(MOBILE_QUERY);
    const update = () => setMobile(checkMobile());
    update();
    mq.addEventListener('change', update);
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-platform'],
    });
    return () => {
      mq.removeEventListener('change', update);
      observer.disconnect();
    };
  }, []);

  return mobile;
}
