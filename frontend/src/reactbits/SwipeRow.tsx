import { useState, type ReactNode } from "react";
import { animate, motion, useMotionValue, useReducedMotion } from "motion/react";
import { Icon } from "../Icon";

export function SwipeRow({ children, action, name }: { children: ReactNode; action?: ReactNode; name: string }) {
  const [open, setOpen] = useState(false);
  const reduced = useReducedMotion();
  const x = useMotionValue(0);
  function reveal(next: boolean) {
    setOpen(next);
    animate(x, next ? -96 : 0, { duration: reduced ? 0 : 0.22 });
  }
  return (
    <li className="relative isolate overflow-hidden rounded-lg border border-line"
      onKeyDown={(e) => { if (e.key === "Escape") reveal(false); }}>
      <motion.div className="relative z-10 flex min-h-16 items-center gap-2 bg-raised py-2 pr-2 pl-4"
        drag={action ? "x" : false} dragConstraints={{ left: -96, right: 0 }} dragElastic={0.05} dragMomentum={false}
        style={{ x }} onDragEnd={() => reveal(x.get() < -48)}>
        <div className={`min-w-0 flex-1 transition-[padding] duration-200 ${open ? "pl-24" : ""}`}>{children}</div>
        {action && <button type="button" className="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-button hover:text-critical"
          aria-expanded={open} aria-label={`Tindakan untuk ${name}`} onClick={() => reveal(!open)}><Icon name="trash" size={20} /></button>}
      </motion.div>
      {action && <div inert={!open} className="absolute inset-y-0 right-0 grid w-24 bg-[#b52b39] [&>button]:text-[#fff]">{action}</div>}
    </li>
  );
}

