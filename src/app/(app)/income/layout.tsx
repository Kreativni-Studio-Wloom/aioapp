import type { ReactNode } from "react";
import { requireUser } from "@/lib/auth";
import { getPickerData } from "@/lib/income/service";
import { TxSheetProvider } from "./_components/tx-sheet";

export default async function IncomeLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  // not awaited: the picker lists are needed only once the add/edit sheet opens, the page must not wait for them
  const data = getPickerData(user.id);
  return <TxSheetProvider data={data}>{children}</TxSheetProvider>;
}
