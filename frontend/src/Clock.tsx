import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

function SlidingNumber({ value }: { value: number }) {
  const reduced = useReducedMotion();
  return <span aria-hidden="true" className="flex">
    {String(value).padStart(2, "0").split("").map((digit, i) => (
      <span key={i} className="relative inline-grid w-[1ch] overflow-hidden">
        {reduced ? digit : <AnimatePresence initial={false}>
          <motion.span key={digit} className="col-start-1 row-start-1" initial={{ y: "100%" }} animate={{ y: 0 }}
            exit={{ y: "-100%" }} transition={{ duration: 0.25, ease: "easeOut" }}>{digit}</motion.span>
        </AnimatePresence>}
      </span>
    ))}
  </span>;
}

export function Clock() {
  const [time, setTime] = useState(() => new Date());
  useEffect(() => {
    const interval = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);
  const local = time.toTimeString().slice(0, 8);
  return (
    <time dateTime={local} aria-label={`Waktu lokal ${local}`} title="Waktu lokal perangkat" className="flex items-center gap-0.5 font-mono text-sm sm:text-base">
      <SlidingNumber value={time.getHours()} />
      <span aria-hidden="true" className="text-zinc-500">:</span>
      <SlidingNumber value={time.getMinutes()} />
      <span aria-hidden="true" className="text-zinc-500">:</span>
      <SlidingNumber value={time.getSeconds()} />
    </time>
  );
}
