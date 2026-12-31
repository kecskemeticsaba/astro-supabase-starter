import type { APIRoute } from "astro";
import { createClient } from "@supabase/supabase-js";
import { createSign } from "node:crypto";
import { publicDisplayName } from "../../utils/privacy";

export const prerender = false;

const TEXTS: Record<string, { body: string; url: string }> = {
  follow: { body: "bekövetett téged 👥", url: "/kozosseg" },
  like: { body: "kedvelte a bejegyzésedet ❤️", url: "/feed" },
  live: { body: "élő adást indított 📡", url: "/elo" },
  comment: { body: "kommentelt a bejegyzésedhez 💬", url: "/feed" },
  message: { body: "üzenetet küldött neked ✉️", url: "/uzenetek" },
  post: { body: "új bejegyzést tett közzé 📝", url: "/feed" },
  group_post: { body: "új bejegyzést tett közzé egy csoportodban 👥", url: "/groups" },
  story: { body: "új történetet tett közzé ⭕", url: "/feed" },
  battle: { body: "párbajra hívott ⚔️ Koppints, és csatlakozz!", url: "/elo" },
};

function base64url(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

/** FCM HTTP v1 küldés service account kulccsal (Netlify env: FCM_SERVICE_ACCOUNT). */
async function sendFcm(
  serviceAccount: { project_id: string; client_email: string; private_key: string },
  token: string,
  title: string,
  body: string,
  url: string,
): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  const signature = signer.sign(serviceAccount.private_key).toString("base64url");
  const jwt = `${header}.${claims}.${signature}`;

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });
  if (!tokenRes.ok) return false;
  const { access_token } = (await tokenRes.json()) as { access_token?: string };
  if (!access_token) return false;

  const res = await fetch(
    `https://fcm.googleapis.com/v1/projects/${serviceAccount.project_id}/messages:send`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${access_token}`,
      },
      body: JSON.stringify({
        message: {
          token,
          notification: { title, body },
          data: { url },
          android: { priority: "high" },
        },
      }),
    },
  );
  return res.ok;
}

export const POST: APIRoute = async ({ request }) => {
  const json = (obj: unknown, status = 200) =>
    new Response(JSON.stringify(obj), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  const supabaseUrl = import.meta.env.PUBLIC_SUPABASE_URL as string | undefined;
  const anonKey = import.meta.env.PUBLIC_SUPABASE_ANON_KEY as string | undefined;
  const serviceKey = import.meta.env.SUPABASE_SERVICE_ROLE_KEY as string | undefined;
  const fcmRaw = import.meta.env.FCM_SERVICE_ACCOUNT as string | undefined;
  if (!supabaseUrl || !anonKey) return json({ ok: false }, 500);
  // Amíg a push-kulcsok nincsenek beállítva, csendben kihagyjuk.
  if (!serviceKey || !fcmRaw) return json({ ok: true, skipped: true });

  const auth = request.headers.get("authorization") ?? "";
  const accessToken = auth.replace(/^Bearer\s+/i, "");
  if (!accessToken) return json({ ok: false }, 401);

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  const { data: userData } = await userClient.auth.getUser();
  const actorId = userData.user?.id;
  if (!actorId) return json({ ok: false }, 401);

  const body = (await request.json().catch(() => ({}))) as {
    recipientId?: string;
    type?: string;
  };
  const recipientId = body.recipientId ?? "";
  const type = body.type ?? "";
  if (!recipientId || recipientId === actorId || !TEXTS[type]) {
    return json({ ok: false }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey);
  const [{ data: actor }, { data: tokens }] = await Promise.all([
    admin.from("profiles").select("display_name, username").eq("id", actorId).single(),
    admin.from("device_tokens").select("token").eq("user_id", recipientId),
  ]);
  if (!tokens || tokens.length === 0) return json({ ok: true, sent: 0 });

  let serviceAccount: { project_id: string; client_email: string; private_key: string };
  try {
    serviceAccount = JSON.parse(fcmRaw);
  } catch {
    return json({ ok: false }, 500);
  }

  const actorName = publicDisplayName(actor?.display_name, actor?.username, "Valaki");
  const { body: text, url } = TEXTS[type];
  let sent = 0;
  for (const row of tokens) {
    const ok = await sendFcm(
      serviceAccount,
      row.token as string,
      "VYBE ⚡",
      `${actorName} ${text}`,
      type === "message" && actor?.username
        ? `/uzenetek?user=${encodeURIComponent(actor.username)}`
        : type === "battle" && actor?.username
          ? `/elo?host=${encodeURIComponent(actor.username)}&mode=join`
          : url,
    ).catch(() => false);
    if (ok) sent += 1;
  }
  return json({ ok: true, sent });
};
