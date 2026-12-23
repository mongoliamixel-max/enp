// BTGT connectivity check (read-only). Prints configuration STATUS (never the
// values of secrets), then — unless --no-login — logs in with the configured
// account, reads today's shipment list and reports counts. The session is not
// stored. If the login form does not match, the names of the form's input
// fields are printed so BTGT_USERNAME_FIELD / BTGT_PASSWORD_FIELD can be set.
//
//   npm run btgt:check
//   npm run btgt:check -- --no-login
import "./load-env";

async function main() {
  const { btgtEnv, missingConfig, maskUsername } = await import("../src/server/btgt/config");
  const { BtgtClient, BtgtLoginError } = await import("../src/server/btgt/client");
  const { parseShipmentList, parseLoginForm } = await import("../src/server/btgt/parse");
  const { BtgtHttp } = await import("../src/server/btgt/http");
  const { prisma } = await import("../src/server/db");
  const { ubDayKey } = await import("../src/lib/format");
  const env = btgtEnv();
  const yes = (b: boolean) => (b ? "✓" : "✗");
  console.log("BTGT тохиргоо:");
  console.log(`  BTGT_BASE_URL           ${env.baseUrl} (зөвшөөрсөн хост: ${env.allowedHosts.join(", ")})`);
  console.log(`  BTGT_USERNAME           ${yes(Boolean(env.username))} ${env.username ? maskUsername(env.username) : ""}`);
  console.log(`  BTGT_PASSWORD           ${yes(Boolean(env.password))} ${env.password ? "(тохируулсан)" : ""}`);
  console.log(`  BTGT_LOGIN_URL          ${yes(Boolean(env.loginUrl))} ${env.loginUrl}`);
  console.log(`  BTGT_USERNAME_FIELD     ${yes(Boolean(env.usernameField))} ${env.usernameField}`);
  console.log(`  BTGT_PASSWORD_FIELD     ${yes(Boolean(env.passwordField))} ${env.passwordField}`);
  console.log(`  BTGT_SESSION_ENCRYPTION_KEY ${yes(env.sessionKey.length >= 16)} ${env.sessionKey ? "(тохируулсан)" : "(сесс хадгалагдахгүй)"}`);
  console.log(`  BTGT_SYNC_ENABLED       ${env.syncEnabled}`);
  console.log(`  batch=${env.batchSize} timeout=${env.timeoutMs}ms delay=${env.delayMs}ms`);
  if (process.argv.includes("--no-login")) return;

  if (env.loginUrl) {
    // Show the login form's field NAMES (no values) to help configuration.
    try {
      const page = await new BtgtHttp(env).request(env.loginUrl, { purpose: "login" });
      const form = parseLoginForm(page.html);
      if (form) console.log(`Нэвтрэх форм: action=${form.action ?? "(өөрөө)"} method=${form.method} талбарууд: ${form.inputNames.join(", ")}${form.hasCaptcha ? " · CAPTCHA илэрсэн" : ""}`);
      else console.log("Нэвтрэх хуудсанд нууц үгийн талбартай форм олдсонгүй.");
    } catch (e) {
      console.log(`Нэвтрэх хуудсыг уншиж чадсангүй: ${e instanceof Error ? e.message : e}`);
    }
  }
  const missing = missingConfig(env);
  if (missing.length) {
    console.log(`\nНэвтрэхгүй: дутуу хувьсагч ${missing.join(", ")}`);
    process.exitCode = 1;
    return;
  }
  try {
    const client = new BtgtClient(env, undefined, undefined, false);
    await client.login();
    console.log("Нэвтрэлт: ✓");
    const today = ubDayKey(new Date());
    const rows = parseShipmentList(await client.shipmentList(today, today));
    console.log(`Өнөөдрийн хаагдсан ачилт (${today}): ${rows.length}, дэлгэрэнгүй холбоостой: ${rows.filter((r) => r.detailPath).length}`);
    console.log(`Нийт хүсэлт: ${client.requests}`);
  } catch (e) {
    console.log(`Алдаа: ${e instanceof Error ? e.message : "тодорхойгүй"}`);
    if (e instanceof BtgtLoginError && e.detectedFields.length) console.log(`Формд олдсон талбарууд: ${e.detectedFields.join(", ")}`);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error("btgt:check FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});
