"use client";
import { useState, type ReactElement, type ReactNode, type RefObject } from "react";
import {
  motion,
  AnimatePresence,
  useScroll,
  useMotionValueEvent,
} from "motion/react";
import { Link } from "react-router";
import { cn } from "../ui";

export const FloatingNav = ({
  navItems = [],
  children,
  dock,
  className,
  container,
  action,
}: {
  children?: ReactNode;
  dock?: { visible: boolean; onChange: (visible: boolean) => void };
  navItems?: {
    name: string;
    link: string;
    icon?: ReactElement;
  }[];
  className?: string;
  container?: RefObject<HTMLElement | null>;
  action?: { label: string; onClick: () => void };
}) => {
  const { scrollY, scrollYProgress } = useScroll({ container });
  const [visible, setVisible] = useState(false);

  useMotionValueEvent(scrollY, "change", (current) => {
    const previous = scrollY.getPrevious() ?? 0;
    if (dock) dock.onChange(current <= 0 || current < previous);
    else setVisible(scrollYProgress.get() >= 0.05 && current < previous);
  });

  if (dock) return (
    <motion.div className={className} initial={false} inert={!dock.visible} aria-hidden={!dock.visible}
      animate={{ y: dock.visible ? "0%" : "110%", opacity: dock.visible ? 1 : 0 }}
      transition={{ duration: 0.38, ease: [0.22, 0.75, 0.3, 1] }}>
      {children}
    </motion.div>
  );

  return (
    <AnimatePresence mode="wait">
      <motion.div
        role="navigation"
        aria-label="Pintasan"
        inert={!visible}
        initial={{
          opacity: 1,
          y: -100,
        }}
        animate={{
          y: visible ? 0 : -100,
          opacity: visible ? 1 : 0,
        }}
        transition={{
          duration: 0.2,
        }}
        className={cn(
          "flex max-w-fit fixed top-10 inset-x-0 mx-auto z-[5000] items-center justify-center",
          className
        )}
      >
        <div className="flex items-center justify-center gap-2 rounded-full border border-white/10 bg-white/80 px-2 py-1.5 shadow-lg shadow-black/10 backdrop-blur-md dark:border-white/10 dark:bg-black/50">
          {/* Nav items container */}
          <div className="flex items-center gap-1">
            {navItems.map((navItem, idx: number) => (
              <Link
                key={`link-${idx}`}
                to={navItem.link}
                aria-label={navItem.name}
                className={cn(
                  "relative flex items-center gap-1 rounded-full px-4 py-2 text-sm font-medium text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white"
                )}
              >
                <span className="block sm:hidden">{navItem.icon}</span>
                <span className="hidden sm:block">{navItem.name}</span>
              </Link>
            ))}
          </div>

          {/* Divider */}
          <div className="h-5 w-px bg-neutral-200 dark:bg-white/10" />

          {/* CTA Button */}
          <button type="button" onClick={action?.onClick} className="relative rounded-full bg-neutral-900 px-4 py-2 text-sm font-medium text-white transition-all hover:bg-neutral-800 hover:shadow-lg hover:shadow-neutral-900/20 dark:bg-white dark:text-black dark:hover:bg-neutral-100 dark:hover:shadow-white/20">
            <span>{action?.label ?? "Login"}</span>
          </button>
        </div>
      </motion.div>
    </AnimatePresence>
  );
};
