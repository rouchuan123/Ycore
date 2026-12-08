import {useEffect, useState} from 'react';

export function formatRunDuration(durationMs: number) {
  const seconds = Math.floor(Math.max(0, durationMs) / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return (hours ? hours + 'h' : '') + (hours || minutes ? minutes + 'min' : '') + seconds % 60 + 's';
}

export function RunElapsed({startedAt}: {startedAt: number}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [startedAt]);

  return <span className="tabular-nums">已用时 {formatRunDuration(now - startedAt)}</span>;
}
