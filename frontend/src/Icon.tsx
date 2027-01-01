import { useId } from "react";

/** Ikon garis 24 x 24, tebal 1,75, sesuai bagian 4 dokumen desain. */
const PATHS = {
  pin: "M12 21S5 14 5 9a7 7 0 1 1 14 0c0 5-7 12-7 12ZM15 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  trash: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7",
  overview: "M4 5.5A1.5 1.5 0 0 1 5.5 4h4v7H4zM14.5 4h4A1.5 1.5 0 0 1 20 5.5V9h-5.5zM14.5 13H20v5.5a1.5 1.5 0 0 1-1.5 1.5h-4zM4 15h5.5v5h-4A1.5 1.5 0 0 1 4 18.5z",
  sensor: "M3 12.5h4l2.5-7 4.5 13 2.5-6H21",
  map: "M9 4 3.5 6.5v13.5L9 17.5l6 2.5 5.5-2.5V4L15 6.5zM9 4v13.5M15 6.5V20",
  alert: "M6.5 10a5.5 5.5 0 0 1 11 0c0 5 2 6 2 6.5h-15c0-.5 2-1.5 2-6.5M10 20h4",
  risk: "M4.5 18a9 9 0 1 1 15 0M12 14l4-5M12 15.2a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4",
  route: "M6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4M18 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4M8 18h7a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h3",
  pump: "M4 20V9h9v11M4 13h9M13 11h3.5V7.5H20M16.5 7.5V4.5M18.5 11.5c1 1.3 1.7 2.2 1.7 3.1a1.7 1.7 0 0 1-3.4 0c0-.9.7-1.8 1.7-3.1M3 20h18",
  device: "M7 7h10v10H7zM10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5",
  report: "M6 3.5h8l4.5 4.5v12.5H6zM14 3.5V8h4.5M9 12.5h6M9 16h6",
  users: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M2.5 20c0-3.6 2.9-5.5 6.5-5.5s6.5 1.9 6.5 5.5M15.5 4.3a3.5 3.5 0 0 1 0 6.4M18 14.9c2.2.7 3.5 2.4 3.5 5.1",
  logout: "M10 4H6a1.5 1.5 0 0 0-1.5 1.5v13A1.5 1.5 0 0 0 6 20h4M15 8l4 4-4 4M19 12H9.5",
  info: "M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17M12 11v5M12 8v.1",
  scenario: "M4 7h9M17 7h3M4 17h3M11 17h9M15 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4M9 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4",
  soil: "M12 20v-8M12 14c-4 0-6-2-6-6 4 0 6 2 6 6M12 12c0-4 2-6 6-6 0 4-2 6-6 6M4 20h16",
  temperature: "M14 13.5V5.5a2 2 0 1 0-4 0v8a4 4 0 1 0 4 0M12 9v8",
  humidity: "M12 3.5c3.5 4.2 6 7.1 6 10.5a6 6 0 0 1-12 0c0-3.4 2.5-6.3 6-10.5M9 14.5a3 3 0 0 0 3 3",
  smoke: "M3.5 9H14a2.5 2.5 0 1 0-2.4-3.2M3.5 13h14a2.5 2.5 0 1 1-2.4 3.2M3.5 17H10",
} as const;
export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className ?? ""}`}><path d={PATHS[name]} /></svg>;
}

/** Tanda FIREPEAT: api dengan daun di dalamnya. */
export function Logo({ size = 28 }: { size?: number }) {
  const id = useId();
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 32 32" className="shrink-0">
      <mask id={id}><rect width="32" height="32" fill="#fff" /><path d="M16 27.5c-5-3-5.5-8.5 0-14 5.5 5.5 5 11 0 14" fill="#000" /></mask>
      <path mask={`url(#${id})`} d="M17 2c.8 5.4 9 8.6 9 17.3A10 10 0 0 1 16 30 10 10 0 0 1 6 19.3c0-4.3 2.3-6.6 4-9.3.6 1.7 1.4 2.7 2.6 3.2C12.4 8.8 13.6 4.7 17 2" fill="var(--moss)" />
      <path d="M16 27.5V18M16 23.5l2.3-2.3M16 21.5l-1.8-1.8" stroke="var(--moss)" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
