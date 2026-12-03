import { SessionGuard } from "@/components/shell/SessionGuard";
import { AdminPage } from "@/features/admin/AdminPage";

export default function Page() {
  return (
    <SessionGuard>
      <AdminPage />
    </SessionGuard>
  );
}
