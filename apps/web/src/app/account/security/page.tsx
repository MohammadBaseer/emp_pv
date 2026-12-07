import { SessionGuard } from "@/components/shell/SessionGuard";
import { SecurityPage } from "@/features/account/SecurityPage";

export default function Page() {
  return (
    <SessionGuard>
      <SecurityPage />
    </SessionGuard>
  );
}
