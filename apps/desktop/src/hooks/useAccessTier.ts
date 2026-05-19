// 사용자 등급 — admin / vip / user. 🔒 기능 게이트용
import { useEffect, useState } from "react";
import { useAuthStore } from "../stores/authStore";

const ADMIN_EMAIL = "logoros11@gmail.com";

export type AccessTier = "admin" | "vip" | "user";

interface VipIpc {
  check: (email: string) => Promise<{ vip: boolean }>;
}

export function useAccessTier(): AccessTier {
  const session = useAuthStore((s) => s.session);
  const email = session?.user?.email ?? null;
  const [tier, setTier] = useState<AccessTier>("user");

  useEffect(() => {
    if (!email) { setTier("user"); return; }
    if (email === ADMIN_EMAIL) { setTier("admin"); return; }
    const ipc = (window as unknown as { tikke?: { vip?: VipIpc } }).tikke?.vip;
    if (!ipc) { setTier("user"); return; }
    let canceled = false;
    void ipc.check(email).then((r) => {
      if (canceled) return;
      setTier(r.vip ? "vip" : "user");
    }).catch(() => { if (!canceled) setTier("user"); });
    return () => { canceled = true; };
  }, [email]);

  return tier;
}

export function useHasLockAccess(): boolean {
  const tier = useAccessTier();
  return tier === "admin" || tier === "vip";
}
