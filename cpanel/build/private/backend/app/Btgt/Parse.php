<?php

declare(strict_types=1);

namespace App\Btgt;

use Symfony\Component\DomCrawler\Crawler;

/**
 * HTML parsers for the three verified BTGT levels (src/server/btgt/parse.ts):
 *   ClosedOrderList (table#closeList)  -> shipments
 *   ShopClosedOrderList                -> customer orders of one shipment
 *   ViewOrder (#print_area)            -> invoice header + canonical lines
 * Columns are located by HEADER TEXT, never by position. Only #print1x is
 * used for invoice lines. Raw HTML is never stored or returned.
 */
final class Parse
{
    public const SHIPMENT_LINK_TYPES = ['жагсаалт', 'Падаан', 'Падаан хураангуй', 'Нэгтгэл А', 'Нэгтгэл Б', 'Тооцооны хуудас', 'Буцаалт'];

    private const SHIPMENT_COLUMNS = [
        'orderAmount' => '/захиалгын дүн|нийт дүн|^дүн$/u',
        'deliveryAmount' => '/хүргэлт.*дүн|хүргэсэн дүн/u',
        'ton' => '/тонн|^тн$/u',
        'boxQty' => '/хайрцаг/u',
        'productQty' => '/ширхэг|тоо ширхэг|бүтээгдэхүүний тоо/u',
        'closingEmployee' => '/хаасан ажилтан|хаасан/u',
        'salesperson' => '/борлуулагч|худалдааны төлөөлөгч/u',
        'shipDate' => '/^огноо$|ачилтын огноо/u',
        'branch' => '/салбар|агуулах/u',
        'vehicle' => '/машин|тээврийн хэрэгсэл|улсын дугаар/u',
        'distributor' => '/дистрибьют|түгээгч/u',
        'driver' => '/жолооч/u',
        'locked' => '/түгжээ|гүйлгээ|төлөв/u',
    ];

    // Order matters: the more specific header must be matched before "Борлуулагч".
    private const ORDER_COLUMNS = [
        'orderTaker' => '/захиалга авсан|^хт$|худалдааны төлөөлөгч/u',
        'deliveryPerson' => '/борлуулагч|хүргэсэн ажилтан/u',
        'invoiceNumber' => '/падаан|баримт|нэхэмжлэх|^№ ?дугаар$/u',
        'customerCode' => '/харилцагчийн код|дэлгүүрийн код|^код$/u',
        'customerId' => '/харилцагчийн id|^id$/u',
        'customerName' => '/харилцагч|дэлгүүр|байгууллага|хэрэглэгч/u',
        'orderDate' => '/огноо/u',
        'paymentMethod' => '/төлбөр|төлөлт/u',
        'deliveredAmount' => '/хүргэсэн дүн|хүргэлтийн дүн|хүргэгдсэн/u',
        'returnAmount' => '/буцаалт|буцаасан/u',
        'orderAmount' => '/захиалгын дүн|^дүн$|нийт дүн/u',
        'status' => '/төлөв|статус/u',
    ];

    private const VIEW_ORDER_RE = '#/vieworder/(\d{1,20})/(\d{4}-\d{2}-\d{2})#i';

    private const HEADER_LABELS = [
        'invoiceNumber' => '/падаан(ы)? ?(№|дугаар)|баримтын дугаар|^№$/u',
        'invoiceAt' => '/огноо|хугацаа/u',
        'paymentMethod' => '/төлбөр(ийн)? ?(хэлбэр|төрөл)|төлөлт/u',
        'organization' => '/байгууллага|нийлүүлэгч|борлуулагч байгууллага/u',
        'customerName' => '/харилцагч|худалдан авагч|дэлгүүр/u',
        'customerAddress' => '/хаяг/u',
        'deliveryPerson' => '/борлуулагч|түгээгч|хүргэсэн/u',
        'totalQty' => '/нийт тоо|нийт ширхэг|тоо ширхэг/u',
        'totalAmount' => '/нийт (төлөх )?дүн|төлөх дүн|нийт үнэ/u',
    ];

    public const ORDER_COLUMNS_LIVE = [
        'date' => 'Захиалсан огноо', 'code' => 'Код', 'customer' => 'Харилцагчийн нэр', 'rep' => 'Захиалга авсан ХТ',
        'delivery' => 'Түгээгч', 'payment' => 'Т.хэлбэр', 'type' => 'Төрөл', 'waiting' => 'Хүлээлт',
        'qty' => 'Тоо', 'amount' => 'Захиалгын дүн', 'delivered' => 'Хүргэлт дүн', 'debt' => 'Харилцагчийн авлага',
    ];
    public const NUMERIC_LIVE = ['qty', 'amount', 'delivered', 'debt'];

    public static function doc(string $html): Crawler
    {
        $c = new Crawler(null, 'https://app.gps.mn/', null, false);
        $c->addHtmlContent($html !== '' ? $html : '<html></html>', 'UTF-8');
        return $c;
    }

    public static function clean(?string $s): string
    {
        return trim((string) preg_replace('/[\s\x{00a0}]+/u', ' ', (string) $s));
    }

    private static function norm(string $s): string
    {
        return mb_strtolower(self::clean($s), 'UTF-8');
    }

    /** Upstream text -> stable key for people/customers identified only by name. */
    public static function nameKey(string $name): string
    {
        return mb_substr((string) preg_replace('/[«»"\'.,]/u', '', self::norm($name)), 0, 180);
    }

    private static function text(\DOMNode $n): string
    {
        return $n->textContent;
    }

    /** @return list<\DOMElement> direct element children with one of the tag names */
    public static function children(\DOMNode $n, string ...$tags): array
    {
        $out = [];
        foreach ($n->childNodes as $c) {
            if ($c instanceof \DOMElement && in_array(strtolower($c->nodeName), $tags, true)) {
                $out[] = $c;
            }
        }
        return $out;
    }

    private static function closest(?\DOMNode $n, string $tag): ?\DOMElement
    {
        for ($n = $n?->parentNode; $n instanceof \DOMElement; $n = $n->parentNode) {
            if (strtolower($n->nodeName) === $tag) {
                return $n;
            }
        }
        return null;
    }

    /** @return array<string,int> */
    private static function mapColumns(array $headers, array $spec): array
    {
        $out = [];
        $used = [];
        foreach ($spec as $key => $re) {
            foreach ($headers as $i => $h) {
                if (!isset($used[$i]) && preg_match($re, $h)) {
                    $out[$key] = $i;
                    $used[$i] = true;
                    break;
                }
            }
        }
        return $out;
    }

    private static function headerTexts(Crawler $table): array
    {
        $rows = $table->filter('thead tr');
        $row = $rows->count() ? $rows->getNode($rows->count() - 1) : null;
        if (!$row) {
            foreach ($table->filter('tr') as $tr) {
                if (self::children($tr, 'th')) {
                    $row = $tr;
                    break;
                }
            }
        }
        return $row ? array_map(fn ($c) => self::norm(self::text($c)), self::children($row, 'th', 'td')) : [];
    }

    /** @return list<\DOMElement> */
    private static function dataRows(Crawler $table): array
    {
        $body = $table->filter('tbody')->count() ? $table->filter('tbody tr') : $table->filter('tr');
        $out = [];
        foreach ($body as $tr) {
            if (self::children($tr, 'td') && !self::children($tr, 'th')) {
                $out[] = $tr;
            }
        }
        return $out;
    }

    private static function cellText(array $cells, ?int $i): string
    {
        return $i === null || !isset($cells[$i]) ? '' : self::clean(self::text($cells[$i]));
    }

    /** "2026-12-23 14:05[:10]" (Asia/Ulaanbaatar, UTC+8) -> UTC DB datetime "Y-m-d H:i:s.v". */
    public static function parseUbDateTime(?string $v): ?string
    {
        if (!preg_match('/^(\d{4})[-.\/](\d{2})[-.\/](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/', self::clean($v), $m)) {
            return null;
        }
        $t = gmmktime((int) ($m[4] ?? 0), (int) ($m[5] ?? 0), (int) ($m[6] ?? 0), (int) $m[2], (int) $m[3], (int) $m[1]) - 8 * 3600;
        return gmdate('Y-m-d H:i:s', $t) . '.000';
    }

    public static function parseDay(?string $v): ?string
    {
        return preg_match('/(\d{4})[-.\/](\d{2})[-.\/](\d{2})/', self::clean($v), $m) ? "$m[1]-$m[2]-$m[3]" : null;
    }

    private static function classifyLink(string $text, string $title, string $path): string
    {
        $t = mb_strtolower(self::clean($text) . ' ' . self::clean($title), 'UTF-8');
        $types = self::SHIPMENT_LINK_TYPES;
        usort($types, fn ($a, $b) => mb_strlen($b) <=> mb_strlen($a));
        foreach ($types as $type) {
            if (str_contains($t, mb_strtolower($type, 'UTF-8'))) {
                return $type;
            }
        }
        return preg_match('/shopclosedorderlist/i', $path) ? 'жагсаалт' : 'бусад';
    }

    // ------------------------------------------------------------ Level 1

    public static function shipmentList(string $html, ?array $env = null): array
    {
        $env ??= Config::env();
        $table = self::doc($html)->filter('table#closeList')->first();
        if (!$table->count()) {
            throw new ParseError('Ачилтын жагсаалтын хүснэгт (table#closeList) олдсонгүй');
        }
        $cols = self::mapColumns(self::headerTexts($table), self::SHIPMENT_COLUMNS);
        $out = [];
        $seen = [];
        foreach (self::dataRows($table) as $tr) {
            $cells = self::children($tr, 'td');
            $row = new Crawler($tr);
            $holder = $cells[0]->hasAttribute('arg') ? $cells[0] : null;
            if (!$holder) {
                $h = $row->filter('td[arg]');
                $holder = $h->count() ? $h->getNode(0) : null;
            }
            $externalId = $holder ? self::clean($holder->getAttribute('arg')) : '';
            if ($externalId === '' || !preg_match('/^[A-Za-z0-9_-]{1,64}$/', $externalId) || isset($seen[$externalId])) {
                continue;
            }
            $seen[$externalId] = true;
            $links = [];
            foreach ($row->filter('a[href]') as $a) {
                $path = Urls::toStoredPath($a->getAttribute('href'), $env);
                if ($path) { // mutation links and foreign hosts are dropped
                    $links[] = ['type' => self::classifyLink(self::text($a), $a->getAttribute('title'), $path), 'path' => $path];
                }
            }
            $detail = null;
            foreach ($links as $l) {
                if (preg_match('/shopclosedorderlist/i', $l['path'])) {
                    $detail = $l;
                    break;
                }
            }
            $lockedText = mb_strtolower(self::cellText($cells, $cols['locked'] ?? null), 'UTF-8');
            $lockedAttr = $row->filter('[lock], .locked, .unlock')->count();
            $closeAttr = $holder->hasAttribute('closedate') ? $holder->getAttribute('closedate') : null;
            $c = fn (string $k) => self::cellText($cells, $cols[$k] ?? null);
            $out[] = [
                'externalId' => $externalId,
                'sourceSalesId' => self::clean($holder->getAttribute('sid')) ?: null,
                'salesperson' => $c('salesperson') ?: null,
                'closedAt' => self::parseUbDateTime($closeAttr),
                'shipDate' => self::parseDay($c('shipDate')) ?? self::parseDay($closeAttr),
                'orderAmount' => Numbers::parseAmount($c('orderAmount')),
                'ton' => Numbers::parseAmount($c('ton')),
                'boxQty' => Numbers::parseAmount($c('boxQty')),
                'productQty' => Numbers::parseAmount($c('productQty')),
                'deliveryAmount' => Numbers::parseAmount($c('deliveryAmount')),
                'branch' => $c('branch') ?: null,
                'closingEmployee' => $c('closingEmployee') ?: null,
                'vehicle' => $c('vehicle') ?: null,
                'distributor' => $c('distributor') ?: null,
                'driver' => $c('driver') ?: null,
                'locked' => $lockedText !== '' ? (bool) preg_match('/түгжсэн|түгжигдсэн|locked|хаалттай/u', $lockedText) : ($lockedAttr ? true : null),
                'links' => $links,
                'detailPath' => $detail['path'] ?? null,
            ];
        }
        return $out;
    }

    // ------------------------------------------------------------ Level 2

    public static function shipmentOrders(string $html, ?array $env = null): array
    {
        $env ??= Config::env();
        $doc = self::doc($html);
        $table = null;
        if (($env['orderTableSelector'] ?? '') !== '') {
            try {
                $t = $doc->filter($env['orderTableSelector'])->first();
                $table = $t->count() ? $t : null;
            } catch (\Throwable) {
                $table = null;
            }
        }
        if (!$table) {
            $match = null;
            foreach ($doc->filter('table') as $t) {
                foreach ((new Crawler($t))->filter('a[href]') as $a) {
                    if (preg_match(self::VIEW_ORDER_RE, $a->getAttribute('href'))) {
                        $match = $t; // the last matching table wins (cheerio .last())
                        break;
                    }
                }
            }
            $table = $match ? new Crawler($match) : null;
        }
        if (!$table) {
            if (!$doc->filter('table')->count()) {
                throw new ParseError('Захиалгын жагсаалтын хүснэгт олдсонгүй');
            }
            return [];
        }
        $cols = self::mapColumns(self::headerTexts($table), self::ORDER_COLUMNS);
        $out = [];
        $seen = [];
        foreach (self::dataRows($table) as $tr) {
            $cells = self::children($tr, 'td');
            $link = null;
            foreach ((new Crawler($tr))->filter('a[href]') as $a) {
                if (preg_match(self::VIEW_ORDER_RE, $a->getAttribute('href'))) {
                    $link = $a->getAttribute('href');
                    break;
                }
            }
            if ($link === null) {
                continue;
            }
            $viewPath = Urls::toStoredPath($link, $env);
            preg_match(self::VIEW_ORDER_RE, $link, $m);
            if (!$viewPath || !$m || isset($seen[$m[1]])) {
                continue;
            }
            $seen[$m[1]] = true;
            $c = fn (string $k) => self::cellText($cells, $cols[$k] ?? null);
            $out[] = [
                'externalId' => $m[1],
                'orderDate' => $m[2] ?? self::parseDay($c('orderDate')),
                'invoiceNumber' => $c('invoiceNumber') ?: null,
                'customerName' => $c('customerName') ?: null,
                'customerCode' => $c('customerCode') ?: null,
                'customerId' => $c('customerId') ?: null,
                'orderTaker' => $c('orderTaker') ?: null,
                'deliveryPerson' => $c('deliveryPerson') ?: null,
                'paymentMethod' => $c('paymentMethod') ?: null,
                'orderAmount' => Numbers::parseAmount($c('orderAmount')),
                'deliveredAmount' => Numbers::parseAmount($c('deliveredAmount')),
                'returnAmount' => Numbers::parseAmount($c('returnAmount')),
                'status' => $c('status') ?: null,
                'viewPath' => $viewPath,
            ];
        }
        return $out;
    }

    // ------------------------------------------------------------ Level 3

    private static function headerPairs(Crawler $root): array
    {
        $pairs = [];
        foreach ($root->filter('table.Padaan td, table.Padaan th') as $c) {
            $t = self::clean(self::text($c));
            if (preg_match('/^([^:：]{2,60})[:：]\s*(.*)$/u', $t, $m)) {
                $pairs[] = [self::norm($m[1]), self::clean($m[2])];
            }
        }
        foreach ($root->filter('table.Padaan tr') as $tr) {
            $cells = array_map(fn ($c) => self::clean(self::text($c)), self::children($tr, 'td', 'th'));
            for ($i = 0; $i + 1 < count($cells); $i += 2) {
                if ($cells[$i] !== '' && !str_contains($cells[$i], ':') && $cells[$i + 1] !== '') {
                    $pairs[] = [self::norm($cells[$i]), $cells[$i + 1]];
                }
            }
        }
        return $pairs;
    }

    private static function pick(array $pairs, string $re, ?string $exclude = null): ?string
    {
        foreach ($pairs as [$k, $v]) {
            if (preg_match($re, $k) && $v !== '' && !($exclude && preg_match($exclude, $k))) {
                return $v;
            }
        }
        return null;
    }

    public static function invoice(string $html): array
    {
        $area = self::doc($html)->filter('#print_area')->first();
        if (!$area->count()) {
            throw new ParseError('Падааны хэсэг (#print_area) олдсонгүй');
        }
        $canonical = $area->filter('#print1x table.list')->first();
        if (!$canonical->count()) {
            throw new ParseError('Падааны бүтээгдэхүүний хүснэгт (#print1x table.list) олдсонгүй');
        }
        $warnings = [];
        $lines = [];
        foreach ($canonical->filter('tr') as $tr) {
            $cells = array_map(fn ($c) => self::clean(self::text($c)), self::children($tr, 'td'));
            // Product rows have exactly nine columns and a numeric row number.
            if (count($cells) !== 9 || !preg_match('/^\d+$/', $cells[0])) {
                continue;
            }
            [$no, $name, $code, $pkg, $box, $loose, $total, $price, $lineTotal] = $cells;
            if ($code === '' && $name === '') {
                continue;
            }
            $lines[] = [
                'lineNo' => (int) $no,
                'productName' => $name,
                'productCode' => $code !== '' ? $code : 'NOCODE:' . self::nameKey($name),
                'packageSize' => Numbers::parseAmount($pkg),
                'boxQty' => Numbers::parseQty($box),
                'looseQty' => Numbers::parseQty($loose),
                'totalQty' => Numbers::parseQty($total),
                'unitPrice' => Numbers::parseAmount($price),
                'lineTotal' => Numbers::parseAmount($lineTotal) ?? '0',
                'barcode' => null,
            ];
        }
        // Duplicate line numbers would double count: keep the first occurrence only.
        $unique = [];
        $nos = [];
        foreach ($lines as $l) {
            if (!isset($nos[$l['lineNo']])) {
                $nos[$l['lineNo']] = true;
                $unique[] = $l;
            }
        }
        if (count($unique) !== count($lines)) {
            $warnings[] = 'Давхардсан мөрийн дугаар алгаслаа';
        }
        foreach ($area->filter('#print_pos tr') as $tr) {
            $txt = implode(' | ', array_map(fn ($c) => self::clean(self::text($c)), self::children($tr, 'td')));
            if (!preg_match('/(?:^| )(\d{8}|\d{12,14})(?= |$)/', $txt, $bc)) {
                continue;
            }
            foreach ($unique as $i => $l) {
                if ($l['barcode'] === null && mb_strlen($l['productCode']) >= 3 && str_contains($txt, $l['productCode'])) {
                    $unique[$i]['barcode'] = $bc[1];
                    break;
                }
            }
        }
        $pairs = self::headerPairs($area);
        $printedQty = null;
        $printedAmount = null;
        foreach ($canonical->filter('tr') as $tr) {
            $cells = array_map(fn ($c) => self::clean(self::text($c)), self::children($tr, 'td', 'th'));
            if (!array_filter($cells, fn ($c) => preg_match('/^нийт|^дүн$|^бүгд/iu', $c))) {
                continue;
            }
            $nums = array_values(array_filter(array_map([Numbers::class, 'parseAmount'], $cells), fn ($n) => $n !== null));
            if (count($nums) >= 2) {
                $printedAmount = $nums[count($nums) - 1];
                $printedQty = $nums[count($nums) - 2];
            } elseif (count($nums) === 1) {
                $printedAmount = $nums[0];
            }
        }
        $printedQty ??= Numbers::parseAmount(self::pick($pairs, self::HEADER_LABELS['totalQty']));
        $printedAmount ??= Numbers::parseAmount(self::pick($pairs, self::HEADER_LABELS['totalAmount']));
        $totalQty = Decimal::sum(array_column($unique, 'totalQty'));
        $totalAmount = Decimal::sum(array_column($unique, 'lineTotal'));
        if ($printedQty !== null && !Decimal::eq($printedQty, $totalQty)) {
            $warnings[] = "Нийт тоо зөрүүтэй: падаанд $printedQty, мөрүүдээс $totalQty";
        }
        if ($printedAmount !== null && !Decimal::eq($printedAmount, $totalAmount)) {
            $warnings[] = "Нийт дүн зөрүүтэй: падаанд $printedAmount, мөрүүдээс $totalAmount";
        }
        foreach ($unique as $l) {
            if ($l['unitPrice'] && !Decimal::eq(Decimal::mul($l['unitPrice'], $l['totalQty']), $l['lineTotal'])) {
                $warnings[] = $l['lineNo'] . '-р мөр: үнэ × тоо ≠ дүн';
            }
        }
        $parsed = [
            'invoiceNumber' => self::pick($pairs, self::HEADER_LABELS['invoiceNumber']),
            'invoiceAt' => self::parseUbDateTime(self::pick($pairs, self::HEADER_LABELS['invoiceAt'])),
            'paymentMethod' => self::pick($pairs, self::HEADER_LABELS['paymentMethod']),
            'organization' => self::pick($pairs, self::HEADER_LABELS['organization'], '/харилцагч/u'),
            'customerName' => self::pick($pairs, self::HEADER_LABELS['customerName'], '/хаяг|утас|регистр/u'),
            'customerAddress' => self::pick($pairs, self::HEADER_LABELS['customerAddress']),
            'deliveryPerson' => self::pick($pairs, self::HEADER_LABELS['deliveryPerson'], '/байгууллага/u'),
        ];
        $hashLines = array_map(fn ($l) => [$l['lineNo'], $l['productCode'], $l['totalQty'], $l['unitPrice'], $l['lineTotal']], $unique);
        $contentHash = hash('sha256', json_encode([$parsed['invoiceNumber'], $parsed['paymentMethod'], $hashLines], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        return $parsed + [
            'printedQty' => $printedQty,
            'printedAmount' => $printedAmount,
            'totalQty' => $totalQty,
            'totalAmount' => $totalAmount,
            'lines' => $unique,
            'warnings' => $warnings,
            'contentHash' => $contentHash,
        ];
    }

    // ------------------------------------------------------------ session / login pages

    /** A page that asks for a password means the session is not (or no longer) authenticated. */
    public static function looksLikeLoginPage(string $html): bool
    {
        return self::doc($html)->filter('input[type=password]')->count() > 0;
    }

    public static function loginChallenge(string $html): ?string
    {
        if (preg_match('/captcha|cf-turnstile/i', $html)) {
            return 'CAPTCHA';
        }
        if (preg_match('/one-time-code|нэг удаагийн код|баталгаажуулах код|\b(?:otp|mfa|2fa)\b|two[- ]factor|(?:name|id)=["\'][^"\']*(?:otp|mfa)/iu', $html)) {
            return 'MFA';
        }
        return null;
    }

    private static function enabled(\DOMElement $e): bool
    {
        return !$e->hasAttribute('disabled');
    }

    public static function loginForm(string $html): ?array
    {
        $doc = self::doc($html);
        $password = null;
        foreach ($doc->filter('form input[type=password]') as $p) {
            if (self::enabled($p)) {
                $password = $p;
                break;
            }
        }
        $form = self::closest($password, 'form');
        // app.gps.mn renders standalone inputs and posts aliases through jQuery.
        // Recognize only this known handler. Never evaluate upstream JavaScript.
        $ajaxPath = '/index.php/ajax/index/login';
        $ajax = false;
        if (!$form && $doc->filter('input[name=username]')->count() && $doc->filter('input[type=password][name=password]')->count()) {
            foreach ($doc->filter('script') as $s) {
                $script = self::text($s);
                if (str_contains($script, $ajaxPath) && preg_match('/\$\.post\(\s*status_page\s*,\s*\{\s*u\s*:\s*user\s*,\s*p\s*:\s*pass\s*,\s*a\s*:\s*alogin/', $script)) {
                    $ajax = true;
                    break;
                }
            }
        }
        if (!$form && !$ajax) {
            return null;
        }
        $scope = $ajax ? $doc : new Crawler($form);
        $inputs = array_values(array_filter(iterator_to_array($scope->filter('input[name]'), false), fn ($e) => self::enabled($e)));
        $candidates = array_values(array_filter($inputs, function ($e) {
            if (!$e->hasAttribute('type')) {
                return true;
            }
            return in_array(strtolower($e->getAttribute('type')), ['text', 'email', 'tel', 'number'], true);
        }));
        $username = null;
        foreach ($candidates as $e) {
            if (in_array('username', preg_split('/\s+/', $e->getAttribute('autocomplete')), true)) {
                $username = $e->getAttribute('name');
                break;
            }
        }
        if (!$username) {
            foreach ($candidates as $e) {
                if (preg_match('/user|login|email|account|phone/i', $e->getAttribute('name'))) {
                    $username = $e->getAttribute('name');
                    break;
                }
            }
        }
        if (!$username && $candidates) {
            $username = $candidates[0]->getAttribute('name');
        }
        $buttons = [];
        if ($form) {
            foreach ((new Crawler($form))->filter('button, input[type=submit]') as $b) {
                $isButton = strtolower($b->nodeName) === 'button';
                if (self::enabled($b) && (!$isButton || !$b->hasAttribute('type') || strtolower($b->getAttribute('type')) === 'submit')) {
                    $buttons[] = $b;
                }
            }
        }
        $login = array_values(array_filter($buttons, fn ($b) => preg_match('/login|sign[ -]?in|нэвтрэх/iu', implode(' ', [$b->getAttribute('name'), $b->getAttribute('value'), self::text($b)]))));
        $submit = ($login ?: $buttons)[0] ?? null;
        $fields = [];
        $send = array_values(array_filter($inputs, fn ($e) => strtolower($e->getAttribute('type')) === 'hidden'));
        if ($submit && !in_array($submit, $send, true)) {
            $send[] = $submit;
        }
        foreach ($send as $e) {
            $name = $e->getAttribute('name');
            if ($name === '') {
                continue;
            }
            $value = $e->getAttribute('value');
            $fields[$name] = !array_key_exists($name, $fields) ? $value : array_merge((array) $fields[$name], [$value]);
        }
        if ($ajax) {
            $fields['a'] = $doc->filter('input[name=autologin][checked]')->count() ? 'checked' : '';
        }
        $csrfMeta = $doc->filter('meta[name="csrf-token"]');
        $paramMeta = $doc->filter('meta[name="csrf-param"]');
        $csrf = $csrfMeta->count() ? $csrfMeta->attr('content') : null;
        $param = $paramMeta->count() ? $paramMeta->attr('content') : null;
        if ($csrf && $param && !array_key_exists($param, $fields)) {
            $fields[$param] = $csrf;
        }
        $action = $submit && $submit->hasAttribute('formaction') ? $submit->getAttribute('formaction') : ($form && $form->hasAttribute('action') ? $form->getAttribute('action') : null);
        $method = ($submit ? $submit->getAttribute('formmethod') : '') ?: ($form ? $form->getAttribute('method') : '') ?: 'post';
        return [
            'ajax' => $ajax,
            'action' => $ajax ? $ajaxPath : $action,
            'method' => strtolower(trim($method)),
            'usernameNames' => array_map(fn ($e) => $e->getAttribute('name'), $candidates),
            'username' => $ajax ? 'u' : $username,
            'password' => $ajax ? 'p' : $password?->getAttribute('name'),
            'fields' => $fields,
            'csrfHeader' => $csrf && !$param ? $csrf : null,
            'inputNames' => array_map(fn ($e) => $e->getAttribute('name') . ' (' . strtolower($e->getAttribute('type') ?: 'text') . ')', $inputs),
            'hasCaptcha' => self::loginChallenge($html) === 'CAPTCHA',
        ];
    }

    // ------------------------------------------------------------ customer orders (OrderListShop2)

    public static function customerOrderForm(string $html): array
    {
        $doc = self::doc($html);
        $first = $doc->filter('input[name=searchdate]');
        $formEl = $first->count() ? self::closest($first->getNode(0), 'form') : null;
        $form = $formEl ? new Crawler($formEl) : null;
        $value = function (string $name) use ($form): string {
            if (!$form) {
                return '';
            }
            $i = $form->filter('input[name="' . $name . '"]');
            return $i->count() ? (string) $i->attr('value') : '';
        };
        $managers = [];
        if ($form) {
            foreach ($form->filter('select[name="manager[]"] option') as $o) {
                if ($o->hasAttribute('selected')) {
                    $managers[] = $o->getAttribute('value');
                }
            }
        }
        if (!$form || $value('searchdate2') === '' || !$managers) {
            throw new ParseError('GPS.mn хайлтын талбар өөрчлөгдсөн байна.');
        }
        return ['searchdate' => $value('searchdate'), 'searchdate2' => $value('searchdate2'), 'manager[]' => $managers,
            'searchRD' => '', 'searchNo' => '', 'huviarlalt' => '0', 'devList' => $value('devList'), 'search' => 'Хайх'];
    }

    public static function customerOrders(string $html): array
    {
        $table = self::doc($html)->filter('table#ordersList')->first();
        $rows = $table->count() ? iterator_to_array($table->filter('tr'), false) : [];
        $headers = $rows ? array_map(fn ($e) => self::clean(self::text($e)), self::children($rows[0], 'th')) : [];
        $indexes = [];
        foreach (self::ORDER_COLUMNS_LIVE as $k => $label) {
            $i = array_search($label, $headers, true);
            if ($i === false) {
                throw new ParseError('GPS.mn захиалгын хүснэгтийн багана таарахгүй байна.');
            }
            $indexes[$k] = $i;
        }
        $result = [];
        foreach (array_slice($rows, 1) as $tr) {
            $cells = self::children($tr, 'td');
            if (!$cells || array_filter($cells, fn ($c) => $c->hasAttribute('colspan'))) {
                continue;
            }
            if (count($cells) <= max($indexes)) {
                throw new ParseError('Захиалгын мөр дутуу байна.');
            }
            $row = [];
            foreach ($indexes as $key => $i) {
                $clone = $cells[$i]->cloneNode(true);
                foreach (iterator_to_array((new Crawler($clone))->filter('script, style, button, select'), false) as $rm) {
                    $rm->parentNode?->removeChild($rm);
                }
                $text = self::clean($clone->textContent);
                $row[$key] = in_array($key, self::NUMERIC_LIVE, true) ? (Numbers::parseAmount($text) ?? $text) : $text;
            }
            $result[] = $row;
        }
        return $result;
    }
}
