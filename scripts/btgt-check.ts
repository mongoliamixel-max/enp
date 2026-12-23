// BTGT connectivity check (read-only). Prints configuration STATUS (never the
// values of secrets), then — unless --no-login — logs in with the configured
// account, reads today's shipment list and reports counts. The session is not
// stored. Only status and counts are printed.
//   npm run btgt:check
//   npm run btgt:check -- --no-login
import "./load-env";

async function main() {
  const { btgtEnv, missingConfig } = await import("../src/server/btgt/config");
  const { BtgtClient, BtgtLoginError } = await import("../src/server/btgt/client");
  const { parseShipmentList } = await import("../src/server/btgt/parse");
  const { prisma } = await import("../src/server/db");
  const { ubDayKey } = await import("../src/lib/format");
  const env = btgtEnv();
  const yes = (b: boolean) => (b ? "✓" : "✗");
  console.log("BTGT тохиргоо:");
  console.log(`  BTGT_BASE_URL           ${yes(URL.canParse(env.baseUrl) && new URL(env.baseUrl).origin === "https://app.gps.mn")}`);
  console.log(`  BTGT_USERNAME           ${yes(Boolean(env.username))}`);
  console.log(`  BTGT_PASSWORD           ${yes(Boolean(env.password))}`);
  console.log(`  BTGT_SESSION_ENCRYPTION_KEY ${yes(env.sessionKey.length >= 16)}`);
  console.log(`  Login form: ${env.loginUrl || env.usernameOverride || env.passwordOverride ? "manual overrides" : "automatic"}`);
  console.log(`  batch=${env.batchSize} timeout=${env.timeoutMs}ms delay=${env.delayMs}ms`);
  if (process.argv.includes("--no-login")) return;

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
    console.log(e instanceof BtgtLoginError ? e.message : "BTGT холболт эсвэл ачилтын хуудасны шалгалт амжилтгүй.");
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(() => {
  console.error("btgt:check FAILED");
  process.exit(1);
});
