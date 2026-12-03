import { SessionGuard } from "@/components/shell/SessionGuard";
import { StartPage } from "@/features/auth/StartPage";

export default function Page() {
  return (
    <SessionGuard>
      <StartPage />
    </SessionGuard>
  );
}
