import type { ReactNode } from "react";
import { MrfTabFiles } from "@/src/features/requests/MrfPdfPicker";

export default function Layout({ children }: { children: ReactNode }) {
  return <MrfTabFiles>{children}</MrfTabFiles>;
}
