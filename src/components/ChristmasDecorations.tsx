import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { isChristmasSeason } from '@/utils/christmasSeason';

const ChristmasContext = createContext(false);

export const useChristmasSeason = () => useContext(ChristmasContext);

export function ChristmasProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState(false);

  useEffect(() => {
    const update = () => setActive(isChristmasSeason(new Date()));
    update();
    const interval = window.setInterval(update, 60_000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  return <ChristmasContext.Provider value={active}>{children}</ChristmasContext.Provider>;
}

export function ChristmasSnow() {
  const active = useChristmasSeason();
  if (!active) return null;

  return (
    <div className="christmas-snow" aria-hidden="true">
      {Array.from({ length: 24 }, (_, index) => {
        const duration = 14 + (index % 5) * 2;
        return (
          <span
            key={index}
            style={{
              left: `${((index + 0.5) / 24) * 100}%`,
              fontSize: `${10 + (index % 3) * 2}px`,
              animationDuration: `${duration}s`,
              animationDelay: `${-duration * ((index * 7) % 24) / 24}s`,
            }}
          >
            ❄
          </span>
        );
      })}
    </div>
  );
}
