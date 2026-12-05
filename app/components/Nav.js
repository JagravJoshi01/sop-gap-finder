"use client";

import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Pipeline" },
  { href: "/gaps", label: "Gaps" },
  { href: "/ask", label: "Ask" },
  { href: "/sources", label: "Sources" },
  { href: "/sops", label: "SOPs" },
];

export default function Nav() {
  const path = usePathname();
  return (
    <nav>
      {LINKS.map((l) => {
        const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
        return (
          <a key={l.href} href={l.href} className={active ? "active" : ""}>
            {l.label}
          </a>
        );
      })}
    </nav>
  );
}
