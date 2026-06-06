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

export async function sendDiscordAlert(
  webhookUrl: string,
  data: SecurityAlert | UserConnectedAlert
): Promise<void> {
  let embed: Record<string, unknown>;

  if (data.type === "USER_CONNECTED") {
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
