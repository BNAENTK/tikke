// Discord 웹훅으로 보안 알림을 전송하는 헬퍼
type SecurityAlert = {
  type: "BLOCKED" | "RATE_LIMITED";
  ip: string;
  country: string;
  asn: number;
  asOrg: string;
  url: string;
};

type UserConnectedAlert = {
  type: "USER_CONNECTED";
  email: string;
  name?: string;
  userId: string;
  role?: string;
  tiktokId?: string;
  ip: string;
  country: string;
};

// 구글 로그인 접속 — 틱톡 미연결 시점. 틱톡 연결과 별도 type/dedup으로 분리해 서로 묻히지 않게 함.
type LoginAlert = {
  type: "LOGIN";
  email: string;
  name?: string;
  userId: string;
  role?: string;
  ip: string;
  country: string;
};

// 틱톡 아이디 연결 — tiktokId 확정 시점에만 발송.
type TiktokConnectedAlert = {
  type: "TIKTOK_CONNECTED";
  /** "tiktok" | "youtube" — yukke 판 연결을 구분한다. 없으면 틱톡(구버전 앱). */
  platform?: string;
  email: string;
  name?: string;
  userId: string;
  tiktokId: string;
  ip: string;
  country: string;
};

// 리그 컷오프 수집 정지 — cron은 돌지만 upsert가 30분+ 전멸한 상태 (과거 409 사태형 조용한 고장)
type CutoffStaleAlert = {
  type: "CUTOFF_STALE";
  lastSuccessAt: string;
  stalledMinutes: number;
};

// 수집용 틱톡 세션 만료(20003). 위 CUTOFF_STALE 은 "멈췄다"만 말하고 이건 "왜"를 말한다.
type RankSessionExpiredAlert = {
  type: "RANK_SESSION_EXPIRED";
  detail: string;
};

// DB 이상 증가 — 평소 증가의 몇 배로 불었을 때. 용량 한도가 아니라 "오늘 갑자기"를 잡는 알림이다.
type DbGrowthAlert = {
  type: "DB_GROWTH";
  totalMb: number;
  grewMb: number;
  normalMb: number;
  culprits: string;
};

// 마지막 전송 성공/실패 기록 키. wrangler kv key get 으로 바로 읽어 진단한다.
export const DISCORD_OK_KEY = "discord:last_ok";
export const DISCORD_ERR_KEY = "discord:last_error";

/**
 * @returns 전송 성공 여부. 호출부가 "보냈을 때만 dedup 키를 남기는" 데 쓴다 —
 * 키를 먼저 쓰고 보내면, 전송이 실패했을 때 키만 남아 그 사용자의 알림이 영구히 막힌다.
 */
export async function sendDiscordAlert(
  webhookUrl: string,
  data: SecurityAlert | UserConnectedAlert | LoginAlert | TiktokConnectedAlert | CutoffStaleAlert | RankSessionExpiredAlert | DbGrowthAlert,
  kv?: KVNamespace
): Promise<boolean> {
  let embed: Record<string, unknown>;

  if (data.type === "CUTOFF_STALE") {
    embed = {
      title: "🔴 리그 컷오프 수집 정지",
      color: 0xff0000,
      fields: [
        { name: "마지막 성공", value: data.lastSuccessAt, inline: true },
        { name: "정지 시간", value: `${data.stalledMinutes}분`, inline: true },
        { name: "확인", value: "wrangler tail에서 [cutoff-cron] 로그 확인 (409/세션만료/파싱 실패)", inline: false },
      ],
      timestamp: new Date().toISOString(),
    };
  } else if (data.type === "DB_GROWTH") {
    embed = {
      title: "📈 DB 이상 증가",
      color: 0xffaa00,
      fields: [
        { name: "증가 속도", value: `${data.grewMb}MB/h (평소 ${data.normalMb}MB/h)`, inline: true },
        { name: "총 크기", value: `${data.totalMb}MB`, inline: true },
        { name: "증가한 표", value: data.culprits, inline: false },
      ],
      timestamp: new Date().toISOString(),
    };
  } else if (data.type === "RANK_SESSION_EXPIRED") {
    embed = {
      title: "🔑 수집 세션 만료",
      color: 0xff6600,
      fields: [
        { name: "원인", value: data.detail, inline: false },
      ],
      timestamp: new Date().toISOString(),
    };
  } else if (data.type === "LOGIN") {
    embed = {
      title: "🔵 구글 로그인",
      color: 0x3b82f6,
      fields: [
        { name: "이름", value: data.name || "(없음)", inline: true },
        { name: "이메일", value: data.email || "(없음)", inline: true },
        { name: "역할", value: data.role || "일반", inline: true },
        { name: "IP", value: `${data.ip} (${data.country})`, inline: false },
      ],
      timestamp: new Date().toISOString(),
    };
  } else if (data.type === "TIKTOK_CONNECTED") {
    const isYt = data.platform === "youtube";
    embed = {
      title: isYt ? "🔴 유튜브 연결" : "🟢 틱톡 연결",
      color: isYt ? 0xff0000 : 0x00cc66,
      fields: [
        // 앱은 로그인해야 연결 화면에 갈 수 있다. 그런데도 비어 있다면 토큰이 안 실려 온 것이므로
        // "없음"이 아니라 원인을 적는다 — 구버전 앱이거나 세션이 끊긴 상태다.
        { name: "이름", value: data.name || "(토큰 없음)", inline: true },
        { name: "이메일", value: data.email || "(토큰 없음 — 구버전/세션끊김)", inline: true },
        { name: isYt ? "유튜브 채널" : "틱톡 아이디", value: data.tiktokId, inline: true },
        { name: "IP", value: `${data.ip} (${data.country})`, inline: false },
      ],
      timestamp: new Date().toISOString(),
    };
  } else if (data.type === "USER_CONNECTED") {
    embed = {
      title: "🟢 사용자 접속",
      color: 0x00cc66,
      fields: [
        { name: "이름", value: data.name || "(없음)", inline: true },
        { name: "이메일", value: data.email || "(없음)", inline: true },
        { name: "역할", value: data.role || "일반", inline: true },
        { name: "틱톡 아이디", value: data.tiktokId || "(미연결)", inline: true },
        { name: "IP", value: `${data.ip} (${data.country})`, inline: false },
      ],
      timestamp: new Date().toISOString(),
    };
  } else {
    const emoji = data.type === "BLOCKED" ? "🚫" : "⚠️";
    const title = data.type === "BLOCKED" ? "차단된 IP 접근 시도" : "속도 제한 초과";
    embed = {
      title: `${emoji} ${title}`,
      color: data.type === "BLOCKED" ? 0xff0000 : 0xff9900,
      fields: [
        { name: "IP", value: data.ip, inline: true },
        { name: "국가", value: data.country, inline: true },
        { name: "ASN", value: `${data.asn} (${data.asOrg})`, inline: false },
        { name: "URL", value: data.url.replace("https://api.tikke.kr", "") || "/", inline: false },
      ],
      timestamp: new Date().toISOString(),
    };
  }

  // 응답을 안 보면 웹훅이 삭제·만료돼도 조용히 사라진다. 그러면 "알림이 안 온다"를 만났을 때
  // 언제부터 안 왔는지, 워커 문제인지 앱 문제인지 가릴 근거가 하나도 안 남는다.
  // 마지막 성공/실패를 KV에 남겨 두면 그걸 읽는 것만으로 판별된다.
  // 공용 키 하나만 남기면 나중에 온 알림이 덮어써서 "틱톡 알림은 언제 마지막으로 갔나"를 알 수 없다
  // (실제로 그것 때문에 이번 누락을 판별하지 못했다) → 타입별로도 같이 남긴다.
  const stamp = async (key: string, value: Record<string, unknown>): Promise<void> => {
    const payload = JSON.stringify({ at: new Date().toISOString(), type: data.type, ...value });
    try { await kv?.put(key, payload); } catch { /* 기록 실패로 알림을 막지 않는다 */ }
    try { await kv?.put(`${key}:${data.type}`, payload); } catch { /* 위와 같음 */ }
  };
  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ embeds: [embed] }),
    });
    if (res.ok) { await stamp(DISCORD_OK_KEY, {}); return true; }
    const body = await res.text().catch(() => "");
    console.error(`[discord] ${res.status} type=${data.type} ${body.slice(0, 200)}`);
    await stamp(DISCORD_ERR_KEY, { status: res.status, body: body.slice(0, 300) });
    return false;
  } catch (e) {
    console.error(`[discord] 전송 실패 type=${data.type}:`, String(e).slice(0, 200));
    await stamp(DISCORD_ERR_KEY, { status: 0, body: String(e).slice(0, 300) });
    return false;
  }
}
