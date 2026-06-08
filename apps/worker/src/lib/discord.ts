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
  email: string;
  name?: string;
  userId: string;
  tiktokId: string;
  ip: string;
  country: string;
};

export async function sendDiscordAlert(
  webhookUrl: string,
  data: SecurityAlert | UserConnectedAlert | LoginAlert | TiktokConnectedAlert
): Promise<void> {
  let embed: Record<string, unknown>;

  if (data.type === "LOGIN") {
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
    embed = {
      title: "🟢 틱톡 연결",
      color: 0x00cc66,
      fields: [
        { name: "이름", value: data.name || "(없음)", inline: true },
        { name: "이메일", value: data.email || "(없음)", inline: true },
        { name: "틱톡 아이디", value: data.tiktokId, inline: true },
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

  await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ embeds: [embed] }),
  });
}
