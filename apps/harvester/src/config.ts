// 상시 하베스터 설정 — 전부 환경변수로 받는다 (Electron 설정 DB 대체).
// secret 값은 어떤 로그에도 남기지 않는다.

export interface HarvesterConfig {
  /** 정적 세션 폴백. RANK_SESSION_SECRET 이 있으면 워커 KV 세션이 우선한다. */
  tiktokSessionId: string;
  /** 워커 /admin/rank/session 에서 살아 있는 세션을 받아오기 위한 시크릿 (운영자 전용). */
  rankSessionSecret: string;
  workerBase: string;
  supabaseUrl: string;
  supabaseKey: string;
  ttTargetIdc: string;
}

// 데스크탑 collector 와 동일한 공개 anon 키 (RLS 로 보호되는 값 — secret 아님).
const DEFAULT_SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const DEFAULT_SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";

const stripBom = (s: string): string => s.replace(/^﻿/, "").trim();

export function loadConfig(): HarvesterConfig {
  return {
    tiktokSessionId: stripBom(process.env.TIKTOK_SESSION_ID ?? ""),
    rankSessionSecret: stripBom(process.env.RANK_SESSION_SECRET ?? ""),
    workerBase: stripBom(process.env.WORKER_BASE ?? "") || "https://api.tikke.kr",
    supabaseUrl: stripBom(process.env.SUPABASE_URL ?? "") || DEFAULT_SB_URL,
    supabaseKey: stripBom(process.env.SUPABASE_ANON_KEY ?? "") || DEFAULT_SB_KEY,
    ttTargetIdc: stripBom(process.env.TT_TARGET_IDC ?? "") || "alisg",
  };
}
