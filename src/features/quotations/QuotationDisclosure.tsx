import type { ReactNode } from "react";
import { MrfDisclosureChevron } from "@/src/features/requests/MrfDisclosureChevron";

export function QuotationDisclosure({ children }: { children: ReactNode }) {
  return (
    <summary className="quotation-disclosure">
      <span>{children}</span>
      <MrfDisclosureChevron />
    </summary>
  );
}
