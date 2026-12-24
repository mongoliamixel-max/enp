"use client";
// Бүртгэл → «Системийг утсандаа суулгах», «Мэдэгдэл идэвхжүүлэх»,
// «Туршилтын мэдэгдэл авах», «Төхөөрөмжийн бүртгэл».
// Permission is requested ONLY after a click; a denied permission is never
// re-requested (the browser would ignore it anyway) — we explain instead.
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { registerPushAction, revokeDeviceAction, sendTestPushAction, unregisterPushAction } from "@/app/actions/push";
import { Button } from "@/components/ui/button";
import { Card, SectionTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { captureInstallPrompt, isStandalone, looksLikeIos, pushSupported, urlBase64ToUint8Array } from "./pwa-env";

export type DeviceRow = { id: string; label: string; createdAt: string; lastSuccessAt: string | null; active: boolean };

const OWNER_KEY = "mixel-push-owner";

type State = { supported: boolean; standalone: boolean; ios: boolean; permission: NotificationPermission | "unsupported"; subscribed: boolean; canInstall: boolean };

export function PwaSetup({ publicKey, enabled, configured, userId, devices }: { publicKey: string; enabled: boolean; configured: boolean; userId: string; devices: DeviceRow[] }) {
  const router = useRouter();
  const [st, setSt] = useState<State | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  async function refresh() {
    const supported = pushSupported();
    let subscribed = false;
    if (supported) {
      const reg = await navigator.serviceWorker.getRegistration();
      subscribed = Boolean(await reg?.pushManager.getSubscription());
    }
    setSt({
      supported,
      standalone: isStandalone(),
      ios: looksLikeIos(),
      permission: supported ? Notification.permission : "unsupported",
      subscribed,
      canInstall: Boolean(window.__mixelInstallPrompt),
    });
  }

  useEffect(() => {
    captureInstallPrompt();
    void refresh();
    const onAvail = () => void refresh();
    window.addEventListener("mixel-install-available", onAvail);
    // Keep a rotated subscription in sync — only for the same employee who enabled it on this browser.
    (async () => {
      try {
        if (!pushSupported() || Notification.permission !== "granted" || localStorage.getItem(OWNER_KEY) !== userId) return;
        const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
        if (sub) await registerPushAction(sub.toJSON());
      } catch {}
    })();
    return () => window.removeEventListener("mixel-install-available", onAvail);
  }, [userId]);

  const enable = () =>
    start(async () => {
      setMsg(null);
      try {
        if (!pushSupported()) return setMsg({ ok: false, text: "Энэ хөтөч/төхөөрөмж Web Push дэмжихгүй байна." });
        if (Notification.permission === "denied") return setMsg({ ok: false, text: "Мэдэгдлийн зөвшөөрлийг өмнө нь хаасан байна. Хөтөч эсвэл утасны тохиргооноос Mixel-д мэдэгдэл зөвшөөрнө үү." });
        const permission = await Notification.requestPermission();
        if (permission !== "granted") return setMsg({ ok: false, text: "Мэдэгдлийн зөвшөөрөл өгөөгүй тул идэвхжүүлсэнгүй." });
        const reg = await navigator.serviceWorker.ready;
        const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource }));
        const r = await registerPushAction(sub.toJSON());
        if (r.ok) localStorage.setItem(OWNER_KEY, userId);
        setMsg({ ok: r.ok, text: r.message });
      } catch {
        setMsg({ ok: false, text: "Идэвхжүүлж чадсангүй. iPhone дээр зөвхөн нүүр дэлгэцэнд суулгасан аппаас идэвхжүүлнэ." });
      }
      await refresh();
      router.refresh();
    });

  const disable = () =>
    start(async () => {
      const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
      if (sub) {
        const r = await unregisterPushAction(sub.endpoint);
        await sub.unsubscribe().catch(() => false);
        setMsg({ ok: r.ok, text: r.message });
      }
      localStorage.removeItem(OWNER_KEY);
      await refresh();
      router.refresh();
    });

  const install = () =>
    start(async () => {
      const p = window.__mixelInstallPrompt;
      if (!p) return;
      await p.prompt();
      await p.userChoice.catch(() => null);
      window.__mixelInstallPrompt = null;
      await refresh();
    });

  if (!st) return null;
  const iosNeedsInstall = st.ios && !st.standalone;

  return (
    <>
      <SectionTitle>Системийг утсандаа суулгах</SectionTitle>
      <Card id="install" className="space-y-3 p-4 text-[15px]">
        {st.standalone ? (
          <p><Badge variant="success">Суулгасан</Badge> Та Mixel-ийг суулгасан апп-аар нээсэн байна.</p>
        ) : st.canInstall ? (
          <>
            <p>Энэ хөтөч Mixel-ийг апп болгон суулгах боломжтой.</p>
            <Button onClick={install} disabled={pending} className="w-full sm:w-auto">Суулгах</Button>
          </>
        ) : st.ios ? (
          <ol className="list-decimal space-y-1 pl-5">
            <li>Энэ хуудсыг <b>Safari</b> хөтчөөр нээнэ (бусад хөтчөөс суулгахад мэдэгдэл ажиллахгүй байж болно).</li>
            <li>Доор байрлах <b>Хуваалцах</b> (дөрвөлжин дээр сум) товчийг дарна.</li>
            <li><b>Нүүр дэлгэцэнд нэмэх</b> (Add to Home Screen)-ийг сонгоно. «Вэб апп болгон нээх» (Open as Web App) сонголт гарвал асаалттай үлдээнэ.</li>
            <li>Нүүр дэлгэцэн дээрх <b>Mixel</b> дүрсээр апп-аа нээнэ.</li>
            <li>Суулгасан апп дотроос энэ хуудас руу орж <b>Мэдэгдэл идэвхжүүлэх</b> дарна.</li>
          </ol>
        ) : (
          <ol className="list-decimal space-y-1 pl-5">
            <li>Chrome (эсвэл Edge, Samsung Internet) хөтчөөр энэ хуудсыг нээнэ.</li>
            <li>⋮ цэс → <b>Апп суулгах</b> эсвэл <b>Нүүр дэлгэцэнд нэмэх</b>.</li>
            <li>Суулгасан Mixel апп-аа нээж мэдэгдлээ идэвхжүүлнэ.</li>
          </ol>
        )}
        <p className="text-sm text-muted-foreground">Энгийн хавчуурга (bookmark) хийх нь мэдэгдлийг идэвхжүүлэхгүй.</p>
      </Card>

      <SectionTitle>Мэдэгдэл идэвхжүүлэх</SectionTitle>
      <Card id="notifications" className="space-y-3 p-4 text-[15px]">
        {!configured ? (
          <Alert variant="warning">Сервер дээр Web Push хараахан тохируулагдаагүй байна. Мэдэгдлүүд Mixel доторх «Мэдэгдэл» хэсэгт болон Timely-ээр ирсээр байна.</Alert>
        ) : !st.supported ? (
          <Alert variant="warning">
            {iosNeedsInstall
              ? "iPhone/iPad дээр мэдэгдэл авахын тулд эхлээд Safari-аас «Нүүр дэлгэцэнд нэмэх»-ээр суулгаад, суулгасан апп дотроос идэвхжүүлнэ (iOS 16.4 буюу түүнээс хойшх хувилбар)."
              : "Энэ хөтөч/төхөөрөмж Web Push мэдэгдэл дэмжихгүй байна. Мэдэгдлүүд Mixel доторх «Мэдэгдэл» хэсэгт хадгалагдана."}
          </Alert>
        ) : (
          <>
            <p>
              Энэ төхөөрөмж:{" "}
              {st.subscribed && st.permission === "granted" ? <Badge variant="success">Мэдэгдэл идэвхтэй</Badge> : st.permission === "denied" ? <Badge variant="destructive">Зөвшөөрөл хаагдсан</Badge> : <Badge variant="outline">Идэвхжээгүй</Badge>}
            </p>
            {st.permission === "denied" && <p className="text-sm">Та өмнө нь зөвшөөрөл хаасан тул хөтөч дахин асуухгүй. Хөтөч/утасны тохиргоо → Мэдэгдэл → Mixel-ийг зөвшөөрнө үү.</p>}
            {!enabled && <p className="text-sm text-warning">Web Push одоогоор сервер дээр унтраалттай. Төхөөрөмжөө бүртгэж болно, илгээлт идэвхжмэгц ирнэ.</p>}
            <div className="flex flex-col gap-2 sm:flex-row">
              {st.subscribed && st.permission === "granted" ? (
                <>
                  <Button onClick={() => start(async () => setMsg(await sendTestPushAction().then((r) => ({ ok: r.ok, text: r.message }))))} disabled={pending}>
                    Туршилтын мэдэгдэл авах
                  </Button>
                  <Button variant="outline" onClick={disable} disabled={pending}>Энэ төхөөрөмж дээр унтраах</Button>
                </>
              ) : (
                <Button onClick={enable} disabled={pending || st.permission === "denied"}>Мэдэгдэл идэвхжүүлэх</Button>
              )}
            </div>
          </>
        )}
        {msg && <Alert variant={msg.ok ? "success" : "error"}>{msg.text}</Alert>}
        <p className="text-sm text-muted-foreground">Түгжээтэй дэлгэц дээр зөвхөн товч гарчиг харагдана. Дэлгэрэнгүй мэдээллийг апп-д нэвтэрсний дараа харна.</p>
      </Card>

      <SectionTitle count={devices.filter((d) => d.active).length}>Төхөөрөмжийн бүртгэл</SectionTitle>
      <Card className="divide-y divide-border">
        {devices.length ? (
          devices.map((d) => (
            <div key={d.id} className="flex items-center justify-between gap-3 px-4 py-3 text-[15px]">
              <div className="min-w-0">
                <p className="font-semibold">{d.label}</p>
                <p className="text-sm text-muted-foreground">
                  Бүртгэсэн: {d.createdAt}
                  {d.lastSuccessAt ? ` · Сүүлд хүргэсэн: ${d.lastSuccessAt}` : ""}
                </p>
              </div>
              {d.active ? (
                <Button size="sm" variant="ghost" className="text-destructive" disabled={pending} onClick={() => start(async () => { const r = await revokeDeviceAction(d.id); setMsg({ ok: r.ok, text: r.message }); await refresh(); router.refresh(); })}>
                  Хасах
                </Button>
              ) : (
                <Badge variant="outline">Идэвхгүй</Badge>
              )}
            </div>
          ))
        ) : (
          <p className="px-4 py-3 text-[15px] text-muted-foreground">Бүртгэлтэй төхөөрөмж алга.</p>
        )}
      </Card>
    </>
  );
}
