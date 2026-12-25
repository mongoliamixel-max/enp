<?php

declare(strict_types=1);

namespace App\Btgt;

use App\Support\Clock;
use Symfony\Component\DomCrawler\Crawler;

/**
 * BTGT feasibility study (PoC) — passive system explorer (src/server/btgt/explorer.ts).
 * SAFETY: never submits a form, never follows a discovered link, never guesses
 * URLs. Only GETs verified read-only pages or EXACT paths an administrator
 * listed in BTGT_EXPLORER_PAGES. Only sanitized metadata leaves this class:
 * path templates, field names, headers and counts — never row data, hidden
 * field values, cookies or credentials. Nothing is written to disk or MariaDB.
 */
final class Explorer
{
    private const MAX_PAGES = 15;
    private const MAX_LINKS = 300;
    private const MAX_FORMS = 40;
    private const MAX_REFS = 150;
    public const ROW_CAP = 300;
    public const MAX_DAYS = ['shipments' => 7, 'customer-orders' => 3, 'shipment-orders' => 0, 'invoice' => 0];

    private const WRITE_HINT = '/(add|new|create|insert|save|store|update|edit|delete|remove|cancel|approve|confirm|submit|import|upload|transfer|payment|pay(?![a-z]*list)|lock|unlock|close(?!dorder)|reopen|post(?!er)|hadgal|nemeh|ustga|batal|tsutsal)/iu';
    private const DESTRUCTIVE = '/(delete|remove|cancel|approve|confirm|lock|unlock|close(?!dorder)|reopen|transfer|payment|ustga|batal|tsutsal|устгах|цуцлах|батлах|түгжих|тайлах|хаах)/iu';
    private const MENU_CONTAINERS = 'nav, aside, header, #sidebar, .sidebar, .navbar, .menu, #menu, .main-menu, .side-menu, ul.nav, .nav-menu, #nav, .page-sidebar';
    private const CSRF_NAME = '/csrf|xsrf|_token|authenticity|nonce/i';

    private static function clean(?string $s): string
    {
        return Parse::clean($s);
    }

    private static function short(string $s, int $n = 80): string
    {
        return mb_strlen($s) > $n ? mb_substr($s, 0, $n - 1) . '…' : $s;
    }

    private static function attr(\DOMNode $n, string $name): string
    {
        return $n instanceof \DOMElement ? $n->getAttribute($name) : '';
    }

    /** URL -> sanitized template: {id}, {date}, {token}; query values -> {v}. */
    public static function pathTemplate(string $url): string
    {
        $u = parse_url($url);
        $segs = array_map(function ($s) {
            if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $s)) {
                return '{date}';
            }
            if (preg_match('/^\d+$/', $s)) {
                return '{id}';
            }
            if (preg_match('/^[A-Za-z0-9_-]{24,}$/', $s) && preg_match('/\d/', $s)) {
                return '{token}';
            }
            return $s;
        }, explode('/', $u['path'] ?? '/'));
        $keys = [];
        foreach (explode('&', $u['query'] ?? '') as $pair) {
            if ($pair === '') {
                continue;
            }
            $k = urldecode(explode('=', $pair, 2)[0]);
            if (!in_array($k, $keys, true)) {
                $keys[] = $k;
            }
        }
        $keys = array_slice($keys, 0, 20);
        return implode('/', $segs) . ($keys ? '?' . implode('&', array_map(fn ($k) => "$k={v}", $keys)) : '');
    }

    private static function resolve(string $href, string $base): ?string
    {
        try {
            $r = Urls::resolve(trim($href), $base);
            $u = parse_url($r);
            return is_array($u) && isset($u['scheme']) ? $r : null;
        } catch (\Throwable) {
            return null;
        }
    }

    /** Classify a link WITHOUT fetching it. @return array{kind:string,template:?string} */
    public static function classifyHref(?string $href, string $base, ?array $env = null): array
    {
        $env ??= Config::env();
        $h = trim((string) $href);
        if ($h === '' || str_starts_with($h, '#')) {
            return ['kind' => 'anchor', 'template' => null];
        }
        if (preg_match('/^javascript:/i', $h)) {
            return ['kind' => 'javascript', 'template' => null];
        }
        if (preg_match('/^(mailto|tel|data):/i', $h)) {
            return ['kind' => 'external', 'template' => null];
        }
        $abs = self::resolve($h, $base);
        $u = $abs ? parse_url($abs) : null;
        if (!$u || !in_array(strtolower($u['scheme'] ?? ''), ['http', 'https'], true) || empty($u['host'])) {
            return ['kind' => 'external', 'template' => null];
        }
        if (!in_array(strtolower($u['host']), $env['allowedHosts'], true)) {
            return ['kind' => 'external', 'template' => strtolower($u['scheme']) . '://' . strtolower($u['host']) . (isset($u['port']) ? ':' . $u['port'] : '') . '/…'];
        }
        $template = self::pathTemplate($abs);
        $path = strtolower(rawurldecode($u['path'] ?? '/'));
        if (Urls::looksLikeMutation($path)) {
            return ['kind' => 'potential-write', 'template' => $template];
        }
        try {
            Urls::safeUrl($abs, 'read', $env);
            return ['kind' => 'approved-read', 'template' => $template];
        } catch (\Throwable) {
        }
        try {
            Urls::safeUrl($abs, 'explore', $env);
            return ['kind' => 'explorer-approved', 'template' => $template];
        } catch (\Throwable) {
        }
        if (preg_match(self::WRITE_HINT, $path)) {
            return ['kind' => 'potential-write', 'template' => $template];
        }
        return ['kind' => 'unverified', 'template' => $template];
    }

    private static function evidenceForKind(?string $kind): string
    {
        return match ($kind) {
            'approved-read' => 'verified-read',
            'explorer-approved' => 'observed',
            'potential-write' => 'potential-write',
            default => 'unknown',
        };
    }

    // ------------------------------------------------------------ page analysis

    private static function contains(\DOMNode $outer, \DOMNode $inner): bool
    {
        for ($n = $inner->parentNode; $n; $n = $n->parentNode) {
            if ($n->isSameNode($outer)) {
                return true;
            }
        }
        return false;
    }

    private static function analyzeMenus(Crawler $doc, string $base, array $env, string $pageLabel): array
    {
        $roots = array_values(array_filter(iterator_to_array($doc->filter(self::MENU_CONTAINERS), false), fn ($el) => (new Crawler($el))->filter('a')->count() >= 3));
        $outer = array_values(array_filter($roots, function ($el) use ($roots) {
            foreach ($roots as $o) {
                if (!$o->isSameNode($el) && self::contains($o, $el)) {
                    return false;
                }
            }
            return true;
        }));
        $menus = [];
        $item = function (\DOMElement $a) use ($base, $env) {
            $c = self::classifyHref($a->getAttribute('href'), $base, $env);
            return ['text' => self::short(self::clean($a->textContent) ?: (self::clean($a->getAttribute('title')) ?: '—'), 60), 'template' => $c['template'], 'kind' => $c['kind']];
        };
        foreach ($outer as $root) {
            $top = (new Crawler($root))->filter('ul');
            $lis = $top->count() ? Parse::children($top->getNode(0), 'li') : [];
            $loose = [];
            foreach ($lis as $li) {
                $sub = [];
                foreach (Parse::children($li, 'ul', 'div') as $box) {
                    foreach ((new Crawler($box))->filter('a') as $a) {
                        $sub[] = $a;
                    }
                }
                $headEl = Parse::children($li, 'a', 'span', 'div')[0] ?? null;
                $headText = '';
                if ($headEl) {
                    $clone = $headEl->cloneNode(true);
                    foreach (Parse::children($clone, 'ul') as $ul) {
                        $clone->removeChild($ul);
                    }
                    $headText = self::clean($clone->textContent);
                }
                $label = self::short($headText ?: (self::clean($li->firstChild?->textContent) ?: '—'), 60);
                if ($sub) {
                    $menus[] = ['label' => $label, 'items' => array_map($item, array_slice($sub, 0, 60)), 'page' => $pageLabel];
                } else {
                    $a = (new Crawler($li))->filter('a');
                    if ($a->count()) {
                        $loose[] = $item($a->getNode(0));
                    }
                }
            }
            if (!$lis) {
                foreach (array_slice(iterator_to_array((new Crawler($root))->filter('a'), false), 0, 60) as $a) {
                    $loose[] = $item($a);
                }
            }
            if ($loose) {
                $menus[] = ['label' => 'Үндсэн цэс', 'items' => $loose, 'page' => $pageLabel];
            }
        }
        return array_slice($menus, 0, 60);
    }

    private static function analyzeTables(Crawler $doc): array
    {
        $out = [];
        foreach (array_slice(iterator_to_array($doc->filter('table'), false), 0, 40) as $i => $t) {
            $tc = new Crawler($t);
            $id = $t->getAttribute('id');
            $cls = array_values(array_filter(explode(' ', self::clean($t->getAttribute('class')))))[0] ?? '';
            $heads = $tc->filter('thead tr');
            $headRow = $heads->count() ? $heads->getNode($heads->count() - 1) : null;
            if (!$headRow) {
                foreach ($tc->filter('tr') as $tr) {
                    if (Parse::children($tr, 'th')) {
                        $headRow = $tr;
                        break;
                    }
                }
            }
            $headers = $headRow ? array_slice(array_map(fn ($c) => self::short(self::clean($c->textContent), 50), Parse::children($headRow, 'th', 'td')), 0, 40) : [];
            $rowCount = 0;
            foreach ($tc->filter('tr') as $tr) {
                if (Parse::children($tr, 'td')) {
                    $rowCount++;
                }
            }
            if ($headers || $rowCount) {
                $out[] = ['selector' => $id !== '' ? "table#$id" : ($cls !== '' ? "table.$cls" : 'table:nth-of-type(' . ($i + 1) . ')'), 'headers' => $headers, 'rowCount' => $rowCount];
            }
        }
        return $out;
    }

    private static function fieldsOf(Crawler $scope): array
    {
        $fields = [];
        $submits = [];
        $file = false;
        foreach ($scope->filter('input, select, textarea, button') as $el) {
            $tag = strtolower($el->nodeName);
            $type = strtolower($el->getAttribute('type') ?: ($tag === 'button' ? 'submit' : ($tag === 'input' ? 'text' : $tag)));
            if ($tag === 'button' || in_array($type, ['submit', 'button', 'reset', 'image'], true)) {
                $submits[] = self::short(self::clean($el->textContent) ?: (self::clean($el->getAttribute('value')) ?: (self::clean($el->getAttribute('title')) ?: $type)), 40);
                continue;
            }
            if ($type === 'file') {
                $file = true;
            }
            $name = self::clean($el->getAttribute('name'));
            if ($name === '' || array_filter($fields, fn ($f) => $f['name'] === $name)) {
                continue;
            }
            $f = [
                'name' => self::short($name, 60),
                'tag' => $tag,
                'type' => $type,
                'required' => $el->hasAttribute('required') || (bool) preg_match('/required/i', $el->getAttribute('class')),
                'hidden' => $type === 'hidden',
            ];
            if ($tag === 'select') {
                $f['multiple'] = $el->hasAttribute('multiple');
                $f['optionCount'] = (new Crawler($el))->filter('option')->count();
            }
            $fields[] = $f;
        }
        return ['fields' => array_slice($fields, 0, 80), 'submits' => array_slice(array_values(array_unique($submits)), 0, 10), 'file' => $file];
    }

    /** Purpose, evidence, feasibility and risk of a form — never optimistic for writes. */
    public static function assessForm(array $f, string $customerOrdersTemplate): array
    {
        $notes = [];
        $missing = [];
        $names = array_map(fn ($x) => strtolower($x['name']), $f['fields']);
        $labels = mb_strtolower(implode(' ', $f['submitLabels']), 'UTF-8');
        $target = strtolower((string) ($f['action'] ?? ''));
        $isLogin = (bool) array_filter($f['fields'], fn ($x) => $x['type'] === 'password');
        $searchy = (bool) array_filter($names, fn ($n) => preg_match('/search|date|filter|from|to$|хайх/u', $n)) || preg_match('/хайх|search|шүүх|filter/u', $labels);
        $writeWords = preg_match(self::WRITE_HINT, $target) || preg_match('/хадгалах|нэмэх|илгээх|бүртгэх|засах|save|add|submit|update/u', $labels);
        $destructive = preg_match(self::DESTRUCTIVE, $target) || preg_match(self::DESTRUCTIVE, $labels);
        $verifiedSearch = $f['method'] === 'POST' && (
            (preg_match('#/index\.php/home/index/closedorderlist$#i', $target) && in_array('searchdate', $names, true) && in_array('searchdate2', $names, true))
            || ($target === $customerOrdersTemplate && in_array('searchdate', $names, true)));
        if ($isLogin) {
            $purpose = 'login';
        } elseif ($verifiedSearch || ($searchy && !$writeWords && !$destructive && !array_filter($names, fn ($n) => preg_match('/qty|price|amount|too|une/', $n)))) {
            $purpose = 'search';
        } elseif ($f['method'] === 'POST' || $writeWords || $destructive) {
            $purpose = 'data-entry';
        } else {
            $purpose = 'unknown';
        }
        if ($purpose === 'login') {
            $notes[] = 'Нэвтрэлтийг одоо байгаа BTGT интеграц гүйцэтгэдэг. Шинээр илгээхгүй.';
            return ['purpose' => $purpose, 'evidence' => 'observed', 'feasibility' => 'feasible', 'risk' => 'low', 'notes' => $notes, 'missing' => $missing];
        }
        if ($verifiedSearch) {
            $notes[] = 'Одоо байгаа интеграц энэ хайлтыг ашиглаж, зөвхөн унших болохыг баталгаажуулсан.';
            return ['purpose' => $purpose, 'evidence' => 'verified-read', 'feasibility' => 'feasible', 'risk' => 'low', 'notes' => $notes, 'missing' => $missing];
        }
        if ($purpose === 'search') {
            $notes[] = 'Нэр, бүтцээр хайлтын форм гэж таамагласан. Хүсэлтийг илгээж туршаагүй.';
            $missing[] = 'Хайлтын хүсэлт өгөгдөл өөрчлөхгүй гэдгийн баталгаа';
            return ['purpose' => $purpose, 'evidence' => 'inferred', 'feasibility' => 'potential', 'risk' => $f['method'] === 'POST' ? 'medium' : 'low', 'notes' => $notes, 'missing' => $missing];
        }
        $evidence = $purpose === 'data-entry' ? 'potential-write' : 'unknown';
        $missing[] = 'Серверийн бизнесийн дүрэм, баталгаажуулалт';
        $missing[] = 'Амжилттай болон алдааны хариуны формат';
        if (!$f['requiredFields']) {
            $missing[] = 'Заавал бөглөх талбарууд (HTML required атрибутгүй — сервер дээр шалгадаг байж болно)';
        }
        if ($f['csrfFields']) {
            $missing[] = 'CSRF токены хүчинтэй хугацаа, дахин ашиглах эсэх';
        }
        if (array_filter($f['fields'], fn ($x) => $x['tag'] === 'select')) {
            $missing[] = 'Сонголтын утгууд хамаарах BTGT бүртгэлүүд (харилцагч, бараа, агуулах г.м.)';
        }
        if ($f['jsHandlers']) {
            $missing[] = 'JavaScript-ийн нэмэлт тооцоолол / талбар нэмэх эсэх';
        }
        if (!$f['csrfFields']) {
            $notes[] = 'CSRF токен илрээгүй (сесс cookie-д тулгуурладаг байж магадгүй).';
        }
        $notes[] = 'Энэ PoC хэзээ ч илгээхгүй. Action URL олдсон нь бичих интеграц ажиллана гэсэн нотолгоо биш.';
        if ($f['hasFileUpload']) {
            $feasibility = 'vendor';
            $notes[] = 'Файл хуулах талбартай — нийлүүлэгчийн тайлбар шаардлагатай.';
        } elseif ($destructive) {
            $feasibility = 'test-env';
            $notes[] = 'Устгах/батлах/цуцлах/түгжих төрлийн үйлдэл — зөвхөн тусдаа тест орчинд шалгана.';
        } elseif ($f['action'] === null || $f['orphan']) {
            $feasibility = 'insufficient';
            $notes[] = 'Хүсэлтийг JavaScript бүрдүүлдэг — кодын нарийвчилсан шинжилгээ эсвэл хөтөч суурьтай (Playwright) ажиглалт шаардлагатай.';
        } elseif ($purpose === 'data-entry' && $f['fields']) {
            $feasibility = 'potential';
            $notes[] = 'Энгийн HTML POST форм: талбаруудыг серверээс илгээх нь онолын хувьд боломжтой, гэхдээ тест орчинд баталгаажуулах шаардлагатай.';
        } else {
            $feasibility = 'insufficient';
        }
        return ['purpose' => $purpose, 'evidence' => $evidence, 'feasibility' => $feasibility, 'risk' => $purpose === 'data-entry' ? 'high' : 'medium', 'notes' => $notes, 'missing' => $missing];
    }

    private static function analyzeForms(Crawler $doc, string $base, array $env, string $pageLabel, string $module): array
    {
        $out = [];
        $cot = strtolower(self::pathTemplate('https://app.gps.mn' . Urls::CUSTOMER_ORDERS_PATH));
        $metaCsrf = $doc->filter('meta[name="csrf-token"], meta[name="_token"], meta[name="csrf-param"]')->count() > 0;
        $build = function (Crawler $scope, ?\DOMElement $form, int $i) use (&$out, $base, $env, $pageLabel, $module, $metaCsrf, $cot) {
            ['fields' => $fields, 'submits' => $submits, 'file' => $file] = self::fieldsOf($scope);
            if (!$fields && !$submits) {
                return;
            }
            $action = null;
            $actionKind = null;
            $rawAction = $form ? $form->getAttribute('action') : '';
            if ($form && !preg_match('/^javascript:/i', self::clean($rawAction))) {
                $c = self::classifyHref(self::clean($rawAction) ?: $base, $base, $env);
                $action = $c['template'];
                $actionKind = $c['kind'];
            }
            $handlers = [];
            $els = $form ? [$form] : [];
            foreach ($scope->filter('[onclick],[onsubmit],[onchange]') as $e) {
                $els[] = $e;
            }
            foreach ($els as $el) {
                foreach (['onsubmit', 'onclick', 'onchange'] as $ev) {
                    if ($el->getAttribute($ev) !== '') {
                        $handlers[] = "$ev: " . self::short(self::clean($el->getAttribute($ev)), 60);
                    }
                }
            }
            $csrf = array_values(array_map(fn ($x) => $x['name'], array_filter($fields, fn ($x) => preg_match(self::CSRF_NAME, $x['name']))));
            if ($metaCsrf) {
                $csrf[] = '<meta csrf>';
            }
            $f = [
                'id' => $pageLabel . '#' . ($form ? (self::clean($form->getAttribute('id')) ?: (self::clean($form->getAttribute('name')) ?: 'form' . ($i + 1))) : 'formgui'),
                'page' => $pageLabel,
                'module' => $module,
                'action' => $action,
                'actionKind' => $actionKind,
                'method' => $form ? (strtoupper(self::clean($form->getAttribute('method'))) === 'POST' ? 'POST' : 'GET') : 'POST',
                'enctype' => $form ? (self::clean($form->getAttribute('enctype')) ?: null) : null,
                'fields' => $fields,
                'requiredFields' => array_values(array_map(fn ($x) => $x['name'], array_filter($fields, fn ($x) => $x['required'] && !$x['hidden']))),
                'optionalFields' => array_values(array_map(fn ($x) => $x['name'], array_filter($fields, fn ($x) => !$x['required'] && !$x['hidden']))),
                'hiddenFields' => array_values(array_map(fn ($x) => $x['name'], array_filter($fields, fn ($x) => $x['hidden']))),
                'csrfFields' => $csrf,
                'submitLabels' => $submits,
                'jsHandlers' => array_slice(array_values(array_unique($handlers)), 0, 10),
                'hasFileUpload' => $file,
                'orphan' => !$form,
            ];
            $out[] = $f + self::assessForm($f, $cot);
        };
        foreach (array_slice(iterator_to_array($doc->filter('form'), false), 0, self::MAX_FORMS) as $i => $form) {
            $build(new Crawler($form), $form, $i);
        }
        // Named controls outside any form (sent with jQuery): one pseudo-form per page.
        $body = $doc->filter('body');
        if ($body->count()) {
            $clone = $body->getNode(0)->cloneNode(true);
            foreach (iterator_to_array((new Crawler($clone))->filter('form'), false) as $fEl) {
                $fEl->parentNode?->removeChild($fEl);
            }
            $scope = new Crawler($clone);
            if ($scope->filter('input[name], select[name], textarea[name]')->count()) {
                $build($scope, null, 0);
            }
        }
        return $out;
    }

    private static function scanCode(string $code, string $base, array $env, string $page, array &$out): void
    {
        if (preg_match_all('/\$\.ajax\s*\(\s*\{([\s\S]{0,600}?)\}\s*\)/', $code, $mm, PREG_SET_ORDER)) {
            foreach ($mm as $m) {
                if (preg_match('/url\s*:\s*([\'"`])([^\'"`]{1,200})\1/', $m[1], $url)) {
                    $meth = preg_match('/(?:type|method)\s*:\s*[\'"](\w+)[\'"]/i', $m[1], $mt) ? strtoupper($mt[1]) : 'GET';
                    self::push($out, 'ajax', $meth, $url[2], $base, $env, $page);
                }
            }
        }
        $specs = [
            ['ajax', '/\$\.(post|get|getJSON)\s*\(\s*([\'"`])([^\'"`]{1,200})\2/', fn ($m) => $m[1] === 'post' ? 'POST' : 'GET', 3],
            ['fetch', '/\bfetch\s*\(\s*([\'"`])([^\'"`]{1,200})\1/', fn ($m) => null, 2],
            ['xhr', '/\.open\s*\(\s*[\'"](GET|POST|PUT|DELETE)[\'"]\s*,\s*([\'"`])([^\'"`]{1,200})\2/i', fn ($m) => strtoupper($m[1]), 3],
            ['location', '/location(?:\.href)?\s*=\s*([\'"`])([^\'"`]{1,200})\1/', fn ($m) => 'GET', 2],
            ['endpoint-ref', '/([\'"`])((?:https?:\/\/[^\'"`\s]+?)?\/?index\.php\/[A-Za-z0-9_\/.-]{1,150})\1/', fn ($m) => null, 2],
        ];
        foreach ($specs as [$kind, $re, $method, $g]) {
            if (preg_match_all($re, $code, $mm, PREG_SET_ORDER)) {
                foreach ($mm as $m) {
                    self::push($out, $kind, $method($m), $m[$g], $base, $env, $page);
                }
            }
        }
    }

    private static function push(array &$out, string $kind, ?string $method, string $raw, string $base, array $env, string $page): void
    {
        if (count($out) >= self::MAX_REFS || str_contains($raw, '${') || str_contains($raw, '+')) {
            return;
        }
        $c = self::classifyHref($raw, $base, $env);
        if (!$c['template'] || $c['kind'] === 'external') {
            return;
        }
        $evidence = self::evidenceForKind($c['kind']);
        if ($evidence === 'verified-read' && $method === 'POST') {
            $evidence = 'unknown'; // a POST is not assumed to write, nor a GET to be read-only
        }
        foreach ($out as $r) {
            if ($r['template'] === $c['template'] && $r['kind'] === $kind && $r['method'] === $method) {
                return;
            }
        }
        $out[] = ['kind' => $kind, 'method' => $method, 'template' => $c['template'], 'evidence' => $evidence, 'page' => $page];
    }

    /** Passive analysis of one page's HTML. Pure (fixtures in tests). */
    public static function analyzePage(string $html, string $pageUrl, string $label, ?array $env = null): array
    {
        $env ??= Config::env();
        $doc = Parse::doc($html);
        $abs = self::resolve($pageUrl, $env['baseUrl'] . '/');
        $path = $abs ? self::pathTemplate($abs) : '?';
        $t = $doc->filter('title');
        $h = $doc->filter('h1, h2, .page-title, .title');
        $title = self::short(self::clean($t->count() ? $t->getNode(0)->textContent : '') ?: self::clean($h->count() ? $h->getNode(0)->textContent : ''), 120) ?: null;
        $moduleName = $title ?: $label;

        $links = [];
        foreach ($doc->filter('a[href], area[href]') as $a) {
            if (count($links) >= self::MAX_LINKS) {
                break;
            }
            $c = self::classifyHref($a->getAttribute('href'), $pageUrl, $env);
            if (!$c['template'] || isset($links[$c['template']])) {
                continue;
            }
            $links[$c['template']] = ['template' => $c['template'], 'text' => self::short(self::clean($a->textContent) ?: (self::clean($a->getAttribute('title')) ?: '—'), 60), 'kind' => $c['kind'], 'pages' => [$label]];
        }
        $refs = [];
        foreach ($doc->filter('script') as $s) {
            $src = $s->getAttribute('src');
            if ($src !== '') {
                $c = self::classifyHref($src, $pageUrl, $env);
                if ($c['template'] && count($refs) < self::MAX_REFS) {
                    $refs[] = ['kind' => 'script-src', 'method' => null, 'template' => $c['template'], 'evidence' => 'observed', 'page' => $label];
                }
                continue;
            }
            self::scanCode($s->textContent, $pageUrl, $env, $label, $refs);
        }
        $handlerCount = [];
        $fnNames = [];
        $xp = new \DOMXPath($doc->getNode(0)?->ownerDocument ?? new \DOMDocument());
        foreach ($xp->query('//*') as $el) {
            foreach ($el->attributes as $attr) {
                $k = strtolower($attr->name);
                if (!preg_match('/^on[a-z]+$/', $k)) {
                    continue;
                }
                $handlerCount[$k] = ($handlerCount[$k] ?? 0) + 1;
                if (preg_match('/^\s*(?:return\s+)?([A-Za-z_$][\w$.]*)\s*\(/', $attr->value, $fn) && count($fnNames) < 60) {
                    $fnNames[$fn[1]] = true;
                }
                self::scanCode($attr->value, $pageUrl, $env, $label, $refs);
            }
        }
        $handlers = [];
        foreach ($handlerCount as $event => $count) {
            $handlers[] = ['event' => $event, 'count' => $count];
        }
        usort($handlers, fn ($a, $b) => $b['count'] <=> $a['count']);
        $pagination = [];
        if ($doc->filter('.pagination, .paging, .pager, ul.pages')->count()) {
            $pagination[] = 'Хуудаслалтын элемент (.pagination г.м.)';
        }
        if ($doc->filter("a[href*='page='], a[href*='/page/'], a[href*='per_page']")->count()) {
            $pagination[] = 'Хуудасны холбоос (page=…)';
        }
        if (preg_match('/\.DataTable\s*\(|\.dataTable\s*\(/', $html)) {
            $pagination[] = 'DataTables (браузер талын хуудаслалт/хайлт)';
        }
        return [
            'label' => $label,
            'path' => $path,
            'title' => $title,
            'menus' => self::analyzeMenus($doc, $pageUrl, $env, $label),
            'links' => array_values($links),
            'tables' => self::analyzeTables($doc),
            'forms' => self::analyzeForms($doc, $pageUrl, $env, $label, $moduleName),
            'scriptRefs' => $refs,
            'handlers' => $handlers,
            'handlerFunctions' => array_keys($fnNames),
            'pagination' => $pagination,
        ];
    }

    // ------------------------------------------------------------ orchestration

    public static function safeMessage(\Throwable $e): string
    {
        return $e instanceof BtgtError ? $e->getMessage() : 'Хуудсыг уншиж чадсангүй';
    }

    private static function emptyPage(string $key, string $label, string $path, string $status, ?string $error, int $ms): array
    {
        return ['key' => $key, 'label' => $label, 'path' => $path, 'status' => $status, 'httpStatus' => null, 'durationMs' => $ms, 'error' => $error,
            'title' => null, 'menus' => [], 'links' => [], 'tables' => [], 'forms' => [], 'scriptRefs' => [], 'handlers' => [], 'handlerFunctions' => [], 'pagination' => [], 'parsed' => null];
    }

    /** Manually triggered discovery. Bounded: at most MAX_PAGES GET requests (+1 verified report search). */
    public static function runDiscovery(Client $client, ?array $env = null, ?\DateTimeImmutable $now = null): array
    {
        $env ??= Config::env();
        $now ??= Clock::now();
        $startedAt = Clock::iso($now);
        $pages = [];
        $sampleOrders = null;
        $sampleInvoice = null;
        $visit = function (string $key, string $label, string $path, ?callable $parser = null) use (&$pages, $client, $env) {
            if (count($pages) >= self::MAX_PAGES) {
                return;
            }
            $started = microtime(true);
            try {
                $r = $client->explorePage($path);
                $a = self::analyzePage($r['html'], $r['url'], $label, $env);
                $parsed = null;
                if ($parser) {
                    try {
                        $p = $parser($r['html']);
                        $parsed = ['parser' => $p['parser'], 'records' => $p['records'], 'ok' => true, 'message' => null];
                    } catch (\Throwable $e) {
                        $parsed = ['parser' => $key, 'records' => 0, 'ok' => false, 'message' => self::safeMessage($e)];
                    }
                }
                $pages[] = $a + ['key' => $key, 'status' => 'ok', 'httpStatus' => $r['status'], 'durationMs' => (int) round((microtime(true) - $started) * 1000), 'error' => null, 'parsed' => $parsed];
            } catch (\Throwable $e) {
                $pages[] = self::emptyPage($key, $label, $path, 'failed', self::safeMessage($e), (int) round((microtime(true) - $started) * 1000));
            }
        };
        $visit('closed-order-list', 'Хаагдсан ачилт (ClosedOrderList)', Client::SHIPMENT_LIST_PATH, function ($html) use ($env, &$sampleOrders) {
            $rows = Parse::shipmentList($html, $env);
            foreach ($rows as $r) {
                if ($r['detailPath']) {
                    $sampleOrders = $r['detailPath'];
                    break;
                }
            }
            return ['parser' => 'parseShipmentList', 'records' => count($rows)];
        });
        if (!$sampleOrders) {
            $to = Clock::ubDay($now);
            $from = Clock::ubDay($now->modify('-6 days'));
            try {
                foreach (Parse::shipmentList($client->shipmentList($from, $to), $env) as $r) {
                    if ($r['detailPath']) {
                        $sampleOrders = $r['detailPath'];
                        break;
                    }
                }
            } catch (\Throwable) {
                // recorded through the page list below
            }
        }
        $visit('customer-orders', 'Харилцагчийн захиалга (OrderListShop2)', Urls::CUSTOMER_ORDERS_PATH, fn ($html) => ['parser' => 'parseCustomerOrders', 'records' => count(Parse::customerOrders($html))]);
        if ($sampleOrders) {
            $visit('shop-closed-order-list', 'Ачилтын захиалгууд (ShopClosedOrderList)', $sampleOrders, function ($html) use ($env, &$sampleInvoice) {
                $rows = Parse::shipmentOrders($html, $env);
                $sampleInvoice = $rows[0]['viewPath'] ?? null;
                return ['parser' => 'parseShipmentOrders', 'records' => count($rows)];
            });
        } else {
            $pages[] = self::emptyPage('shop-closed-order-list', 'Ачилтын захиалгууд (ShopClosedOrderList)', '—', 'skipped', 'Сүүлийн 7 хоногт ачилт олдсонгүй — жишээ хуудас алгассан', 0);
        }
        if ($sampleInvoice) {
            $visit('view-order', 'Падаан (ViewOrder)', $sampleInvoice, fn ($html) => ['parser' => 'parseInvoice', 'records' => count(Parse::invoice($html)['lines'])]);
        } else {
            $pages[] = self::emptyPage('view-order', 'Падаан (ViewOrder)', '—', 'skipped', 'Жишээ захиалга олдсонгүй — алгассан', 0);
        }
        foreach ($env['explorerPages'] as $p) {
            $visit("explorer:$p", "Судлах хуудас $p", $p);
        }
        return self::aggregate($pages, $env, $startedAt, $client->requests());
    }

    public static function aggregate(array $pages, array $env, string $startedAt, int $requests): array
    {
        $menus = [];
        foreach ($pages as $p) {
            foreach ($p['menus'] as $m) {
                $idx = null;
                foreach ($menus as $i => $x) {
                    if ($x['label'] === $m['label']) {
                        $idx = $i;
                        break;
                    }
                }
                if ($idx === null) {
                    $menus[] = $m;
                    continue;
                }
                foreach ($m['items'] as $it) {
                    $dup = false;
                    foreach ($menus[$idx]['items'] as $x) {
                        if ($x['text'] === $it['text'] && $x['template'] === $it['template']) {
                            $dup = true;
                            break;
                        }
                    }
                    if (!$dup) {
                        $menus[$idx]['items'][] = $it;
                    }
                }
            }
        }
        $links = [];
        foreach ($pages as $p) {
            foreach ($p['links'] as $l) {
                if (isset($links[$l['template']])) {
                    $links[$l['template']]['pages'] = array_values(array_unique([...$links[$l['template']]['pages'], ...$l['pages']]));
                } else {
                    $links[$l['template']] = $l;
                }
            }
        }
        $forms = [];
        foreach ($pages as $p) {
            foreach ($p['forms'] as $f) {
                $key = $f['action'] . '|' . $f['method'] . '|' . implode(',', array_column($f['fields'], 'name'));
                $forms[$key] ??= $f;
            }
        }
        $endpoints = [];
        $rank = ['potential-write', 'verified-read', 'observed', 'inferred', 'unknown'];
        $add = function (string $template, ?string $method, string $evidence, string $source) use (&$endpoints, $rank) {
            $e = $endpoints[$template] ?? ['template' => $template, 'methods' => [], 'evidence' => $evidence, 'sources' => []];
            if ($method && !in_array($method, $e['methods'], true)) {
                $e['methods'][] = $method;
            }
            if (!in_array($source, $e['sources'], true)) {
                $e['sources'][] = $source;
            }
            if (array_search($evidence, $rank, true) < array_search($e['evidence'], $rank, true)) {
                $e['evidence'] = $evidence;
            }
            $endpoints[$template] = $e;
        };
        foreach ($links as $l) {
            if (!in_array($l['kind'], ['anchor', 'javascript', 'external'], true)) {
                $add($l['template'], 'GET', self::evidenceForKind($l['kind']), 'холбоос');
            }
        }
        foreach ($forms as $f) {
            if ($f['action']) {
                $add($f['action'], $f['method'], $f['evidence'], 'форм');
            }
        }
        foreach ($pages as $p) {
            foreach ($p['scriptRefs'] as $r) {
                if ($r['kind'] !== 'script-src') {
                    $add($r['template'], $r['method'], $r['evidence'], 'JS (' . $r['kind'] . ')');
                }
            }
        }
        $eps = array_values($endpoints);
        usort($eps, fn ($a, $b) => strcasecmp($a['template'], $b['template']) ?: strcmp($a['template'], $b['template']));
        $modules = array_values(array_unique(array_filter(array_column($menus, 'label'), fn ($l) => $l !== 'Үндсэн цэс' && $l !== '—')));
        $bu = parse_url($env['baseUrl']);
        return [
            'startedAt' => $startedAt,
            'finishedAt' => Clock::iso(Clock::now()),
            'baseUrl' => is_array($bu) && isset($bu['scheme'], $bu['host']) ? $bu['scheme'] . '://' . $bu['host'] . (isset($bu['port']) ? ':' . $bu['port'] : '') : $env['baseUrl'],
            'requests' => $requests,
            'writeEnabled' => false,
            'writeRequested' => $env['writeRequested'],
            'explorerPagesConfigured' => count($env['explorerPages']),
            'pages' => $pages,
            'modules' => $modules,
            'menus' => $menus,
            'links' => array_values($links),
            'forms' => array_values($forms),
            'endpoints' => $eps,
        ];
    }

    // ------------------------------------------------------------ report

    private static function pct(int $a, int $b): int
    {
        return $b ? (int) round($a / $b * 100) : 0;
    }

    /** Evidence-based Mongolian report. Writes are never reported as working. */
    public static function buildReport(array $d, ?\DateTimeImmutable $now = null): array
    {
        $ok = array_values(array_filter($d['pages'], fn ($p) => $p['status'] === 'ok'));
        $attempted = array_values(array_filter($d['pages'], fn ($p) => $p['status'] !== 'skipped'));
        $notOk = array_values(array_filter($d['pages'], fn ($p) => $p['status'] !== 'ok'));
        $parsedOk = array_values(array_filter($ok, fn ($p) => !empty($p['parsed']['ok'])));
        $parsedBad = array_values(array_filter($ok, fn ($p) => $p['parsed'] && !$p['parsed']['ok']));
        $records = array_sum(array_map(fn ($p) => $p['parsed']['records'] ?? 0, $parsedOk));
        $entry = array_values(array_filter($d['forms'], fn ($f) => $f['purpose'] === 'data-entry'));
        $jsBuilt = count(array_filter($d['forms'], fn ($f) => $f['action'] === null || $f['orphan']))
            + count(array_filter($d['endpoints'], fn ($e) => (bool) array_filter($e['sources'], fn ($s) => str_starts_with($s, 'JS'))));
        $unverifiedLinks = count(array_filter($d['links'], fn ($l) => $l['kind'] === 'unverified'));
        $writeLinks = count(array_filter($d['links'], fn ($l) => $l['kind'] === 'potential-write'));
        $menuItems = array_sum(array_map(fn ($m) => count($m['items']), $d['menus']));
        $by = fn (string $k) => array_values(array_filter($entry, fn ($f) => $f['feasibility'] === $k));
        $nParsed = count($parsedOk);

        $q = [];
        $q[] = ['n' => 1, 'question' => 'BTGT-ийн одоо байгаа мэдээллийг MariaDB-д импортлохгүйгээр манай Next.js интерфейст шууд харуулж болох уу?',
            'answer' => $nParsed ? 'yes' : ($ok ? 'partial' : 'unknown'),
            'text' => $nParsed
                ? "$nParsed хуудсыг серверээс шууд уншиж, одоо байгаа parser-ээр задлан $records бичлэгийг санах ойд харууллаа. Бизнесийн бичлэгийг өгөгдлийн санд хадгалаагүй. \"Шууд дата харах\" хэсэг огноо, хайлт, хуудаслалт, дэлгэрэнгүйг мөн ийм байдлаар харуулна."
                : 'Энэ удаагийн судалгаагаар задалсан хуудас алга. Холболтыг шалгаад дахин ажиллуулна уу.'];
        $q2 = [];
        if ($ok) {
            $q2[] = 'Хандсан: ' . implode('; ', array_map(fn ($p) => $p['label'] . ($p['parsed'] ? ' (' . ($p['parsed']['ok'] ? $p['parsed']['records'] . ' бичлэг' : 'задлалт амжилтгүй') . ')' : ' (бүтэц л шинжилсэн)'), $ok)) . '.';
        }
        if ($notOk) {
            $q2[] = 'Хандаагүй/алгассан: ' . implode('; ', array_map(fn ($p) => $p['label'] . ' — ' . $p['error'], $notOk)) . '.';
        }
        $q2[] = "Бусад $unverifiedLinks хуудсыг зөвшөөрөгдөөгүй тул нээгээгүй.";
        $q[] = ['n' => 2, 'question' => 'BTGT-ийн аль модуль, хуудсанд одоо хандаж, задлах боломжтой вэ?',
            'answer' => $ok ? (($parsedBad || count($ok) < count($attempted)) ? 'partial' : 'yes') : 'unknown', 'text' => implode(' ', $q2)];
        $q[] = ['n' => 3, 'question' => 'Цэс, формыг хуудас бүрийг гараар шалгахгүйгээр автоматаар илрүүлж болох уу?',
            'answer' => $d['menus'] && $ok ? 'partial' : 'unknown',
            'text' => $d['menus']
                ? 'Нэвтэрсэн хуудсуудын HTML-ээс ' . count($d['menus']) . " цэсийн бүлэг, $menuItems цэсийн зүйл, " . count($d['links']) . ' өвөрмөц холбоос, ' . count($d['forms']) . ' форм автоматаар илэрлээ. Гэхдээ зөвхөн зөвшөөрөгдсөн хуудсуудыг нээдэг тул бусад хуудсын доторх формыг илрүүлэхийн тулд админ тэдгээрийг BTGT_EXPLORER_PAGES-д баталгаажуулж нэмэх шаардлагатай (одоо ' . $d['explorerPagesConfigured'] . ').'
                : 'Цэс илэрсэнгүй. Цэс JavaScript-ээр үүсдэг эсвэл хуудсууд уншигдаагүй байж магадгүй; орон нутагт хөтөч ашиглан хянаж шалгах шаардлагатай.'];
        $q[] = ['n' => 4, 'question' => 'BTGT нь PHP формоороо шинэ бичлэгийг хэрхэн хүлээн авдгийг тодорхойлж чадах уу?',
            'answer' => $entry ? 'partial' : 'unknown',
            'text' => $entry
                ? count($entry) . ' мэдээлэл оруулах/өөрчлөх форм илэрсэн: action, method, талбарын нэр, hidden талбар, CSRF шинжилгээг "Мэдээлэл оруулах боломж" хэсэгт харуулав. ' . count(array_filter($entry, fn ($f) => $f['action'] === null || $f['orphan'])) . ' нь хүсэлтээ JavaScript-ээр бүрдүүлдэг. Серверийн дүрэм, хариуны формат нь илгээж туршихгүйгээр тодорхойгүй хэвээр.'
                : 'Шинжилсэн хуудсуудад мэдээлэл оруулах форм илрээгүй. Форм бүхий хуудсыг (жишээ нь шинэ захиалгын хуудас) хөтчөөр нээж, зөвхөн харуулдаг гэдгийг шалгаад BTGT_EXPLORER_PAGES-д нэмбэл бүтцийг нь шинжилнэ.'];
        $q[] = ['n' => 5, 'question' => 'HTTP-ээр шууд бичих интеграц техникийн хувьд боломжтой юу?', 'answer' => 'unknown',
            'text' => 'Баталгаажаагүй. Энэ PoC production дээр ямар ч бичих хүсэлт илгээгээгүй (BTGT_WRITE_ENABLED=false). ' . count($by('potential')) . ' форм энгийн HTML POST тул онолын хувьд боломжтой байж магадгүй, ' . count($by('test-env')) . ' нь устгах/батлах төрлийн, ' . count($by('insufficient')) . ' нь мэдээлэл хангалтгүй. Бодит боломжийг зөвхөн тест орчин эсвэл нийлүүлэгчийн API баримтаар баталгаажуулна.'];
        $q[] = ['n' => 6, 'question' => 'Зарим үйлдэлд хөтөч суурьтай интеграц шаардлагатай юу?', 'answer' => $jsBuilt ? 'partial' : 'unknown',
            'text' => $jsBuilt
                ? "Магадгүй. $jsBuilt хүсэлт/форм JavaScript-ээр (jQuery \$.post/\$.ajax г.м.) бүрдэж байна. Эдгээрийг HTTP-ээр давтахын тулд JS кодын логикийг бүрэн ойлгох, эсвэл хөтөч (Playwright) ашиглах шаардлагатай байж болно. Хөтөч суурьтай хувилбар cPanel дээр ажиллахгүй (Chromium шаардлагатай)."
                : 'Одоогийн нотолгоогоор JavaScript-ээр бүрдсэн хүсэлт илрээгүй ч бүх хуудсыг шинжлээгүй тул тодорхойгүй.'];
        $q[] = ['n' => 7, 'question' => 'Эцэстээ BTGT-г зөвхөн backend болгон, хуучин интерфейсийг манай frontend-ээр солих боломжтой юу?', 'answer' => $nParsed ? 'partial' : 'unknown',
            'text' => 'Унших талд — ' . ($nParsed ? 'тийм, баталгаажсан (шууд HTTP + parser)' : 'баталгаажаагүй') . '. Бичих талд — тодорхойгүй: тест орчин эсвэл албан ёсны API-гүйгээр бичих үйлдлийг найдвартай баталгаажуулах боломжгүй. HTML задлалт нь BTGT-ийн дизайн өөрчлөгдөхөд эвдэрч болзошгүй.'];
        $formsOk = count(array_filter($d['forms'], fn ($f) => count($f['fields']) > 0));
        $q[] = ['n' => 8, 'question' => 'Тодорхой тодорхойлсон, зөвшөөрөгдсөн хуудас, үйлдлүүдийн хэдэн хувийг амжилттай шинжилсэн бэ?',
            'answer' => $attempted ? (count($ok) === count($attempted) ? 'yes' : 'partial') : 'unknown',
            'text' => 'Зөвшөөрөгдсөн ' . count($attempted) . ' хуудаснаас ' . count($ok) . ' (' . self::pct(count($ok), count($attempted)) . "%) амжилттай уншигдсан, $nParsed нь одоо байгаа parser-ээр бүрэн задлагдсан. Илэрсэн " . count($d['forms']) . " формын $formsOk-ийн (" . self::pct($formsOk, count($d['forms'])) . '%) бүтцийг задалсан; бичих үйлдлийн 0%-ийг илгээж баталгаажуулсан. BTGT-ийн нийт хүрээ (бүх модуль, үйлдэл) тодорхойгүй тул системийн нийт хамрах хувийг тооцоогүй.'];
        $blockers = [
            'Тест орчин байхгүй — production дээр бичих үйлдлийг туршихыг хориглосон.',
            'Албан ёсны API / баримт бичиг байхгүй — хариуны формат, бизнесийн дүрэм тодорхойгүй.',
            "$unverifiedLinks хуудас зөвшөөрөгдөөгүй, $writeLinks холбоос өөрчлөлт хийж болзошгүй тул нээгээгүй.",
            'GET хүсэлт ч гэсэн өгөгдөл өөрчилж болзошгүй (хуучин PHP систем) — хуудас бүрийг хүн баталгаажуулах шаардлагатай.',
            ...($jsBuilt ? ['Хүсэлтийн нэг хэсэг JavaScript-ээр бүрддэг.'] : []),
            'HTML задлалт BTGT-ийн загварын өөрчлөлтөд эмзэг.',
        ];
        $q[] = ['n' => 9, 'question' => 'Гол саад бэрхшээлүүд юу вэ?', 'answer' => 'partial', 'text' => implode(' ', $blockers)];
        $recommendation = $nParsed
            ? 'Хэсэгчилсэн интеграц: (1) унших талыг одоо байгаа шууд HTTP + parser аргаар үргэлжлүүлж, шаардлагатай дэлгэцүүдийг MariaDB-д импортлохгүйгээр харуулах; (2) бичих талын хувьд нийлүүлэгчээс албан ёсны API эсвэл тусдаа тест орчин хүсэх; (3) тэр болтол бичих үйлдлийг BTGT-ийн хуучин интерфейсээр хийсээр байх; (4) хөтөч суурьтай интеграцыг зөвхөн API байхгүй, тест орчинд баталгаажсан тохиолдолд, тусдаа серверт авч үзэх.'
            : 'Эхлээд BTGT холболтыг засаж, судалгааг дахин ажиллуулна уу. Одоогийн нотолгоогоор чиглэл тодорхойлох боломжгүй.';
        $q[] = ['n' => 10, 'question' => 'Шууд, хэсэгчилсэн, хөтөч суурьтай, албан ёсны API эсвэл өөр архитектурын аль чиглэлээр үргэлжлүүлэх вэ?', 'answer' => $nParsed ? 'partial' : 'unknown', 'text' => $recommendation];

        return [
            'generatedAt' => Clock::iso($now ?? Clock::now()),
            'questions' => $q,
            'confirmed' => [
                ...array_map(fn ($p) => $p['label'] . ': шууд уншиж, задалсан (' . ($p['parsed']['records'] ?? 0) . ' бичлэг, ' . $p['durationMs'] . ' мс, DB импортгүй)', $parsedOk),
                ...array_map(fn ($f) => $f['module'] . ': хайлтын форм (' . $f['method'] . ' ' . $f['action'] . ') — зөвхөн унших нь баталгаажсан', array_values(array_filter($d['forms'], fn ($f) => $f['evidence'] === 'verified-read'))),
                'Одоо байгаа нэвтрэлт, шифрлэгдсэн сесс, хүсэлтийн хязгаарлалтыг дахин ашиглав.',
            ],
            'potential' => array_map(fn ($f) => $f['module'] . ': ' . $f['method'] . ' ' . $f['action'] . ' (' . count($f['fields']) . ' талбар) — илгээж туршаагүй', $by('potential')),
            'unverified' => [
                ...array_map(fn ($p) => $p['label'] . ': ' . $p['error'], $notOk),
                ...array_map(fn ($p) => $p['label'] . ': ' . $p['parsed']['message'], $parsedBad),
                ...array_map(fn ($f) => $f['module'] . ': хүсэлтийг JavaScript бүрдүүлдэг / мэдээлэл дутуу', $by('insufficient')),
                "$unverifiedLinks зөвшөөрөгдөөгүй хуудас (нээгээгүй)",
            ],
            'vendor' => [
                ...array_map(fn ($f) => $f['module'] . ': ' . ($f['action'] ?? 'JavaScript') . ' (файл хуулах г.м.)', $by('vendor')),
                'Бичих үйлдлийн албан ёсны API эсвэл баримт бичиг',
                'Бизнесийн дүрэм (үнэ, үлдэгдэл, төлбөрийн тооцоо) ба хариуны формат',
            ],
            'testEnv' => [
                ...array_map(fn ($f) => $f['module'] . ': ' . ($f['action'] ?? 'JavaScript') . ' — устгах/батлах/цуцлах төрлийн', $by('test-env')),
                'Бүх бичих үйлдлийн эцсийн баталгаажуулалт',
            ],
            'limitations' => [
                'HTML scraping: BTGT-ийн загвар өөрчлөгдөхөд parser шинэчлэх шаардлагатай.',
                'Нэг байгууллагын бүртгэлээр ажилладаг — тухайн бүртгэлийн эрхээр хязгаарлагдана.',
                'Хүсэлтийн завсар, хугацааны хязгаар, хариуны дээд хэмжээ (8 МБ) үйлчилнэ.',
                'Гадны JavaScript файлуудыг татаж шинжлээгүй (зөвхөн хуудсан доторх скрипт).',
            ],
            'hosting' => [
                'cPanel дээр ажиллана: холболт, судалгаа (PHP DomCrawler), шууд дата харах, тайлан экспорт — нэмэлт үйлчилгээ шаардлагагүй.',
                'Зөвхөн орон нутагт: Playwright/Chromium-оор JavaScript-ээр үүсдэг цэс, сүлжээний хүсэлтийг хянаж бичих (энэ PoC-д суулгаагүй).',
            ],
            'recommendation' => $recommendation,
        ];
    }

    // ------------------------------------------------------------ bounded live preview

    /** Bounded live read of one verified read-only module. Nothing is persisted. */
    public static function preview(Client $client, string $mod, string $from, string $to, string $path, ?array $env = null): array
    {
        $env ??= Config::env();
        $started = microtime(true);
        $finish = function (array $columns, array $all, array $drill, string $source, array $extra = []) use ($mod, $started, $client) {
            return array_merge(['ok' => true, 'module' => $mod, 'meta' => [], 'warnings' => [], 'dbImport' => false], $extra, [
                'columns' => $columns,
                'rows' => array_slice($all, 0, self::ROW_CAP),
                'drill' => array_slice($drill, 0, self::ROW_CAP),
                'total' => count($all),
                'truncated' => count($all) > self::ROW_CAP,
                'durationMs' => (int) round((microtime(true) - $started) * 1000),
                'httpStatus' => $client->http->lastStatus,
                'source' => $source,
                'requests' => $client->requests(),
                'at' => Clock::iso(Clock::now()),
            ]);
        };
        $s = fn ($v) => $v === null ? null : (string) $v;
        if ($mod === 'shipments') {
            $rows = Parse::shipmentList($client->shipmentList($from, $to), $env);
            return $finish(
                ['Ачилт', 'Огноо', 'Борлуулагч', 'Захиалгын дүн', 'Хүргэлтийн дүн', 'Салбар', 'Машин', 'Жолооч', 'Түгжээ'],
                array_map(fn ($r) => [$r['externalId'], $r['shipDate'], $r['salesperson'], $r['orderAmount'], $r['deliveryAmount'], $r['branch'], $r['vehicle'], $r['driver'], $r['locked'] === null ? null : ($r['locked'] ? 'Түгжсэн' : 'Нээлттэй')], $rows),
                array_map(fn ($r) => $r['detailPath'] ? ['module' => 'shipment-orders', 'path' => $r['detailPath']] : null, $rows),
                'POST /index.php/home/index/ClosedOrderList (баталгаажсан хайлт)',
            );
        }
        if ($mod === 'customer-orders') {
            $rows = $client->customerOrders($from, $to);
            $keys = array_keys(Parse::ORDER_COLUMNS_LIVE);
            return $finish(array_values(Parse::ORDER_COLUMNS_LIVE), array_map(fn ($r) => array_map(fn ($k) => ($r[$k] ?? '') !== '' ? (string) $r[$k] : null, $keys), $rows), array_map(fn () => null, $rows),
                'GET/POST /index.php/home/index/OrderListShop2/{id}/{id} (баталгаажсан хайлт)');
        }
        $tpl = 'GET ' . self::pathTemplate(Urls::resolve($path, $env['baseUrl']));
        if ($mod === 'shipment-orders') {
            $rows = Parse::shipmentOrders($client->page($path), $env);
            return $finish(
                ['Захиалга', 'Огноо', 'Падаан', 'Харилцагч', 'Код', 'Захиалга авсан ХТ', 'Борлуулагч', 'Төлбөр', 'Захиалгын дүн', 'Хүргэсэн дүн', 'Буцаалт', 'Төлөв'],
                array_map(fn ($r) => [$r['externalId'], $r['orderDate'], $r['invoiceNumber'], $r['customerName'], $r['customerCode'], $r['orderTaker'], $r['deliveryPerson'], $r['paymentMethod'], $r['orderAmount'], $r['deliveredAmount'], $r['returnAmount'], $r['status']], $rows),
                array_map(fn ($r) => ['module' => 'invoice', 'path' => $r['viewPath']], $rows),
                $tpl,
            );
        }
        $inv = Parse::invoice($client->page($path));
        $meta = array_values(array_filter([
            ['Падааны дугаар', $inv['invoiceNumber']], ['Огноо', Clock::isoFromDb($inv['invoiceAt'])], ['Төлбөр', $inv['paymentMethod']],
            ['Харилцагч', $inv['customerName']], ['Хаяг', $inv['customerAddress']], ['Борлуулагч', $inv['deliveryPerson']],
            ['Нийт тоо (мөрүүдээс)', $inv['totalQty']], ['Нийт дүн (мөрүүдээс)', $inv['totalAmount']],
        ], fn ($p) => (bool) $p[1]));
        return $finish(
            ['№', 'Бараа', 'Код', 'Савлагаа', 'Хайрцаг', 'Задгай', 'Нийт тоо', 'Нэгж үнэ', 'Дүн'],
            array_map(fn ($l) => [(string) $l['lineNo'], $l['productName'], $l['productCode'], $s($l['packageSize']), $l['boxQty'], $l['looseQty'], $l['totalQty'], $s($l['unitPrice']), $l['lineTotal']], $inv['lines']),
            array_map(fn () => null, $inv['lines']),
            $tpl,
            ['meta' => $meta, 'warnings' => $inv['warnings']],
        );
    }
}
