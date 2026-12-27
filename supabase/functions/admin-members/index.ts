// メンバーのアカウント発行・停止・削除・パスワード再発行。
// 認証アカウントの操作には秘密鍵が必要なため、ブラウザではなくここで行う。
// 呼び出した人の権限は、本人のトークンでデータベース関数を呼ぶことで確認する(代表者以外は 403)。
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const LOGIN_DOMAIN = "studio.internal";
const LOGIN_ID = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function key(plural: string, legacy: string): string {
  const keys = Deno.env.get(plural);
  if (keys) {
    const parsed = JSON.parse(keys);
    const value = parsed["default"] ?? Object.values(parsed)[0];
    if (value) return value as string;
  }
  return Deno.env.get(legacy)!;
}

function loginId(value: unknown): string {
  const id = String(value ?? "").trim().toLowerCase();
  if (!LOGIN_ID.test(id)) {
    throw new HttpError(422, "ログインIDは半角英数字と . _ - の3〜32文字で、先頭は英数字にしてください。");
  }
  return id;
}

function password(value: unknown): string {
  const text = String(value ?? "");
  if (text.length < 10 || text.length > 72) throw new HttpError(422, "パスワードは10〜72文字にしてください。");
  return text;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "POST で呼び出してください。" });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const options = { auth: { persistSession: false, autoRefreshToken: false } };
    const admin = createClient(url, key("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY"), options);
    const authorization = req.headers.get("Authorization") ?? "";
    const caller = createClient(url, key("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY"), {
      ...options,
      global: { headers: { Authorization: authorization } },
    });
    const { data: auth } = await admin.auth.getUser(authorization.replace(/^Bearer\s+/i, ""));
    if (!auth.user) throw new HttpError(401, "ログインし直してください。");
    const { data: me } = await admin.from("profiles").select("role,status").eq("id", auth.user.id).maybeSingle();
    if (me?.role !== "admin" || me.status !== "active") throw new HttpError(403, "この操作は代表者だけが行えます。");

    // データベース関数は本人の権限で呼ぶ。活動履歴の操作者も本人になる。
    const call = async (name: string, args: Record<string, unknown>) => {
      const { error } = await caller.rpc(name, args);
      if (error) {
        if (error.code === "23505") throw new HttpError(409, "このログインIDはすでに使われています。");
        const status = /^PT(\d{3})$/.exec(error.code ?? "")?.[1];
        throw new HttpError(status ? Number(status) : 400, status ? error.message : "入力内容を確認してください。");
      }
    };
    const authFail = (error: { code?: string; message: string }): never => {
      if (error.code === "email_exists") throw new HttpError(409, "このログインIDはすでに使われています。");
      if (error.code === "weak_password") throw new HttpError(422, "パスワードが簡単すぎます。別のものにしてください。");
      console.error(error.code, error.message);
      throw new HttpError(500, "認証サービスで処理できませんでした。時間をおいて再度お試しください。");
    };

    const body = await req.json().catch(() => ({}));
    const id = String(body.id ?? "");
    if (body.action !== "create" && !UUID.test(id)) throw new HttpError(422, "メンバーを指定してください。");

    switch (body.action) {
      case "create": {
        const login = loginId(body.login_id);
        const { data, error } = await admin.auth.admin.createUser({
          email: `${login}@${LOGIN_DOMAIN}`,
          password: password(body.password),
          email_confirm: true,
        });
        if (error) authFail(error);
        try {
          await call("register_member", { p_id: data.user!.id, p_login_id: login, p_data: body.data ?? {} });
        } catch (e) {
          await admin.auth.admin.deleteUser(data.user!.id);
          throw e;
        }
        return reply(200, { id: data.user!.id });
      }
      case "set_login": {
        const login = loginId(body.login_id);
        const { data: before } = await admin.from("member_accounts").select("login_id").eq("profile_id", id).maybeSingle();
        if (!before) throw new HttpError(404, "メンバーが見つかりません。");
        await call("set_member_login", { p_id: id, p_login_id: login });
        const { error } = await admin.auth.admin.updateUserById(id, { email: `${login}@${LOGIN_DOMAIN}`, email_confirm: true });
        if (error) {
          await call("set_member_login", { p_id: id, p_login_id: before.login_id });
          authFail(error);
        }
        return reply(200, {});
      }
      case "reset_password": {
        const next = password(body.password);
        await call("flag_password_reset", { p_id: id });
        const { error } = await admin.auth.admin.updateUserById(id, { password: next });
        if (error) authFail(error);
        return reply(200, {});
      }
      case "suspend":
      case "resume": {
        const suspend = body.action === "suspend";
        // 先にデータベース側を止める。この時点で発行済みトークンも使えなくなる。
        await call("set_member_status", { p_id: id, p_status: suspend ? "suspended" : "active" });
        const { error } = await admin.auth.admin.updateUserById(id, { ban_duration: suspend ? "876000h" : "none" });
        if (error) authFail(error);
        return reply(200, {});
      }
      case "delete": {
        await call("set_member_status", { p_id: id, p_status: "deleted" });
        const { error } = await admin.auth.admin.deleteUser(id);
        if (error && error.status !== 404) authFail(error);
        return reply(200, {});
      }
      default:
        throw new HttpError(422, "操作の種類が正しくありません。");
    }
  } catch (e) {
    if (e instanceof HttpError) return reply(e.status, { error: e.message });
    console.error(e);
    return reply(500, { error: "処理中にエラーが発生しました。" });
  }
});
