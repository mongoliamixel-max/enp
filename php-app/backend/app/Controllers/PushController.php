<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Http\HttpError;
use App\Http\Request;
use App\Http\Response;
use App\Notifications\Outbox;
use App\Push\PushConfig;
use App\Push\WebPush;
use App\Security\RateLimiter;
use App\Support\Audit;
use App\Support\Db;
use App\Support\Uuid;

/**
 * Employee Web Push devices (src/app/actions/push.ts). The employee and the
 * session always come from the server-side session — never from the browser.
 */
final class PushController
{
    public static function subscribe(Request $req): Response
    {
        $u = $req->attrs['actor'];
        if (!RateLimiter::hit("push-reg:{$u->id}", 10, 10 * 60_000)) {
            throw new HttpError('Хэт олон оролдлого. Түр хүлээнэ үү.');
        }
        if (!PushConfig::get()['configured']) {
            throw new HttpError('Сервер дээр Web Push тохируулаагүй байна. Админд хандана уу.');
        }
        $v = WebPush::validateSubscription($req->json()['subscription'] ?? null);
        if (!$v['ok']) {
            throw new HttpError($v['message']);
        }
        $r = WebPush::register($u->id, $req->attrs['sessionId'] ?? null, $v['value'], $req->header('user-agent'), $req->header('origin'));
        Audit::log($u->id, 'PUSH_SUBSCRIBED', 'PUSH_SUBSCRIPTION', $r['id'], ['reassigned' => $r['reassigned']]);
        return Response::ok('Энэ төхөөрөмж дээр мэдэгдэл идэвхжлээ.');
    }

    /** "Disable on this device": only the signed-in employee's own row is touched. */
    public static function unsubscribe(Request $req): Response
    {
        $u = $req->attrs['actor'];
        $endpoint = $req->json()['endpoint'] ?? null;
        if (!is_string($endpoint) || strlen($endpoint) > 2000) {
            throw new HttpError('Буруу хүсэлт.');
        }
        $own = Db::value('SELECT id FROM push_subscriptions WHERE endpointHash = ? AND employeeId = ? LIMIT 1', [WebPush::endpointHash($endpoint), $u->id]);
        if ($own) {
            WebPush::revoke(['ids' => [$own]], 'USER_DISABLED');
            Audit::log($u->id, 'PUSH_UNSUBSCRIBED', 'PUSH_SUBSCRIPTION', $own);
        }
        return Response::ok('Энэ төхөөрөмж дээр мэдэгдэл унтарлаа.');
    }

    public static function revokeDevice(Request $req): Response
    {
        $u = $req->attrs['actor'];
        $own = Db::value('SELECT id FROM push_subscriptions WHERE id = ? AND employeeId = ? LIMIT 1', [$req->params['id'], $u->id]);
        if (!$own) {
            throw new HttpError('Төхөөрөмж олдсонгүй.');
        }
        WebPush::revoke(['ids' => [$own]], 'USER_REVOKED');
        Audit::log($u->id, 'PUSH_DEVICE_REVOKED', 'PUSH_SUBSCRIPTION', $own);
        return Response::ok('Төхөөрөмжийг хаслаа.');
    }

    /** Test notification to the signed-in employee's OWN devices only. */
    public static function test(Request $req): Response
    {
        $u = $req->attrs['actor'];
        if (!RateLimiter::hit("push-test:{$u->id}", 3, 60_000)) {
            throw new HttpError('Минутад 3-аас олон туршилт илгээхгүй.');
        }
        $cfg = PushConfig::get();
        if (!$cfg['enabled']) {
            throw new HttpError($cfg['configured'] ? 'Web Push одоогоор унтраалттай байна (WEB_PUSH_ENABLED=false).' : 'Сервер дээр Web Push тохируулаагүй байна.');
        }
        $devices = (int) Db::value('SELECT COUNT(*) FROM push_subscriptions WHERE employeeId = ? AND isActive = 1', [$u->id]);
        if (!$devices) {
            throw new HttpError('Танд мэдэгдэл идэвхжүүлсэн төхөөрөмж алга. Эхлээд «Мэдэгдэл идэвхжүүлэх» дарна уу.');
        }
        Db::transaction(fn () => Outbox::enqueue([[
            'event' => 'TEST', 'channel' => 'WEB_PUSH', 'employeeId' => $u->id, 'source' => 'TEST', 'createdById' => $u->id,
            'dedupeKey' => "PUSHTEST:{$u->id}:" . Uuid::v4(), 'link' => '/notifications',
            'title' => 'Mixel туршилтын мэдэгдэл', 'body' => 'Мэдэгдэл амжилттай ирлээ. Дарахад Мэдэгдлийн жагсаалт нээгдэнэ.',
        ]]));
        Outbox::kick();
        return Response::ok("Туршилтын мэдэгдэл $devices төхөөрөмж рүү илгээгдэж байна. Хэдэн секундын дотор ирэх ёстой (утасны тохиргооноос хамаарна).");
    }
}
