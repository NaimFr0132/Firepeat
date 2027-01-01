/** Sorotan yang meluncur ke item yang ditunjuk. Disadur dari Aceternity UI "Card Hover Effect" (ui.aceternity.com/components/card-hover-effect). */
import { AnimatePresence, motion } from "motion/react";

export function HoverHighlight({ show, id, className }: { show: boolean; id: string; className: string }) {
  return (
    <AnimatePresence>
      {show && <motion.span aria-hidden="true" layoutId={id} className={`absolute inset-0 rounded-md ${className}`}
        initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { duration: 0.15 } }} exit={{ opacity: 0, transition: { duration: 0.15, delay: 0.1 } }} />}
    </AnimatePresence>
  );
}
