<?php

declare(strict_types=1);

namespace App\Btgt;

use App\Support\Clock;
use App\Support\Db;
use PhpOffice\PhpSpreadsheet\Cell\Coordinate;
use PhpOffice\PhpSpreadsheet\Cell\DataType;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Worksheet\Worksheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;

/**
 * Real XLSX reports (src/server/btgt/export.ts, PhpSpreadsheet instead of
 * ExcelJS). Same filters, classification mode and SQL as the screen. Codes
 * and barcodes are text, quantities and money numbers. Text that could be
 * interpreted as a formula is neutralised. The workbook is written to a
 * private temp file and then streamed (memory bounded by CHUNK queries).
 */
final class Export
{
    public const TYPES = [
        'summary' => 'Ерөнхий тайлан',
        'channels' => 'Сувгийн тайлан',
        'reps' => 'Худалдааны төлөөлөгчийн тайлан',
        'products' => 'Бүтээгдэхүүний тайлан',
        'customers' => 'Харилцагчийн тайлан',
        'invoices' => 'Падааны жагсаалт',
        'details' => 'Дэлгэрэнгүй борлуулалтын дата',
        'matrix' => 'Харилцагч-Бүтээгдэхүүний матриц',
    ];
    private const AMOUNT = '#,##0';
    private const QTY = '#,##0.###';
    private const MAX_MATRIX_PRODUCTS = 250;
    private const CHUNK = 1000;

    private Spreadsheet $wb;
    private string $filterText = '';
    private string $completeness = '';
    /** @var array<string,int> next row per sheet */
    private array $rows = [];

    public static function isType(string $v): bool
    {
        return isset(self::TYPES[$v]);
    }

    /** Prevent spreadsheet formula injection (=, +, -, @, tab, CR at the start). */
    public static function safeText(mixed $v): string
    {
        $s = $v === null ? '' : (is_bool($v) ? ($v ? 'true' : 'false') : (string) $v);
        return preg_match('/^[=+\-@\t\r]/', $s) ? "'" . $s : $s;
    }

    public static function formatDateTime(?\DateTimeImmutable $d): string
    {
        return $d ? $d->setTimezone(Clock::ubZone())->format('Y.m.d H:i') : '—';
    }

    private function __construct(private array $f)
    {
        $this->wb = new Spreadsheet();
        $this->wb->getProperties()->setCreator('Mixel To-Do');
        $this->wb->removeSheetByIndex(0);
    }

    private static function filterLines(array $f, array $names): string
    {
        $parts = ['Хугацаа: ' . ($f['from'] || $f['to'] ? ($f['from'] ?: 'Эхнээс') . ' — ' . ($f['to'] ?: 'Өнөөдөр') : 'Бүх хугацаа'), 'Ангилал: ' . Classify::MODE_LABELS[$f['mode']]];
        $label = ['departmentId' => 'Хэлтэс', 'channelId' => 'Суваг', 'repId' => 'ХТ', 'deliveryId' => 'Түгээгч', 'customer' => 'Харилцагч', 'customerId' => 'Харилцагч',
            'product' => 'Бүтээгдэхүүн', 'productCode' => 'Код', 'productId' => 'Бүтээгдэхүүн', 'brand' => 'Брэнд', 'branch' => 'Салбар', 'payment' => 'Төлбөр',
            'shipment' => 'Ачилт', 'invoice' => 'Падаан', 'status' => 'Төлөв'];
        foreach ($label as $k => $l) {
            if (!empty($f[$k])) {
                $parts[] = "$l: " . ($names[$k] ?? $f[$k]);
            }
        }
        return implode(' · ', $parts);
    }

    /** Title block + header row (header frozen, autofilter on). */
    private function sheet(string $name, string $title, array $cols): Worksheet
    {
        $ws = $this->wb->createSheet();
        $ws->setTitle(mb_substr(str_replace(['*', ':', '/', '\\', '?', '[', ']'], ' ', $name), 0, 31));
        foreach ($cols as $i => $c) {
            $L = Coordinate::stringFromColumnIndex($i + 1);
            $ws->getColumnDimension($L)->setWidth($c['width']);
            $fmt = match ($c['kind'] ?? null) { 'amount' => self::AMOUNT, 'qty' => self::QTY, 'text' => '@', default => null };
            if ($fmt) {
                $ws->getStyle("$L:$L")->getNumberFormat()->setFormatCode($fmt);
            }
        }
        $ws->setCellValueExplicit('A1', $title, DataType::TYPE_STRING);
        $ws->getStyle('A1')->getFont()->setBold(true)->setSize(14);
        $ws->setCellValueExplicit('A2', 'Үүсгэсэн: ' . self::formatDateTime(Clock::now()), DataType::TYPE_STRING);
        $ws->setCellValueExplicit('A3', self::safeText($this->filterText), DataType::TYPE_STRING);
        $ws->setCellValueExplicit('A4', self::safeText($this->completeness), DataType::TYPE_STRING);
        foreach ($cols as $i => $c) {
            $ws->setCellValueExplicit(Coordinate::stringFromColumnIndex($i + 1) . '5', $c['header'], DataType::TYPE_STRING);
        }
        $last = Coordinate::stringFromColumnIndex(max(1, count($cols)));
        $ws->getStyle("A5:{$last}5")->getFont()->setBold(true);
        $ws->getStyle("A5:{$last}5")->getFill()->setFillType('solid')->getStartColor()->setARGB('FFF2F2F2');
        $ws->freezePane('A6');
        $ws->setAutoFilter("A5:{$last}5");
        $this->rows[$ws->getTitle()] = 6;
        return $ws;
    }

    private function put(Worksheet $ws, int $row, int $col, mixed $v, ?string $kind): void
    {
        $cell = Coordinate::stringFromColumnIndex($col) . $row;
        if (in_array($kind, ['amount', 'qty', 'int'], true)) {
            if ($v === null || $v === '') {
                return;
            }
            $ws->setCellValueExplicit($cell, Numbers::num($v), DataType::TYPE_NUMERIC);
            if ($kind === 'amount') {
                $ws->getStyle($cell)->getNumberFormat()->setFormatCode(self::AMOUNT);
            }
            return;
        }
        $ws->setCellValueExplicit($cell, self::safeText($v), DataType::TYPE_STRING);
    }

    private function addRow(Worksheet $ws, array $cols, array $values): void
    {
        $r = $this->rows[$ws->getTitle()]++;
        foreach (array_values($values) as $i => $v) {
            $this->put($ws, $r, $i + 1, $v, $cols[$i]['kind'] ?? null);
        }
    }

    private function totalRow(Worksheet $ws, array $values): void
    {
        $r = $this->rows[$ws->getTitle()]++;
        foreach (array_values($values) as $i => $v) {
            $cell = Coordinate::stringFromColumnIndex($i + 1) . $r;
            if (is_int($v) || is_float($v)) {
                $ws->setCellValueExplicit($cell, $v, DataType::TYPE_NUMERIC);
            } else {
                $ws->setCellValueExplicit($cell, self::safeText($v), DataType::TYPE_STRING);
            }
        }
        $ws->getStyle("A$r:" . Coordinate::stringFromColumnIndex(max(1, count($values))) . $r)->getFont()->setBold(true);
    }

    private function note(Worksheet $ws, string $text, bool $italic = false): void
    {
        $r = $this->rows[$ws->getTitle()]++;
        $ws->setCellValueExplicit("A$r", $text, DataType::TYPE_STRING);
        if ($italic) {
            $ws->getStyle("A$r")->getFont()->setItalic(true);
        }
    }

    private static function names(array $f): array
    {
        $out = [];
        $q = fn (string $sql, string $id) => Db::value($sql, [$id]);
        if ($f['channelId'] && ($v = $q('SELECT name FROM btgt_sales_channels WHERE id = ?', $f['channelId']))) {
            $out['channelId'] = $v;
        }
        if ($f['departmentId'] && ($v = $q('SELECT name FROM btgt_sales_departments WHERE id = ?', $f['departmentId']))) {
            $out['departmentId'] = $v;
        }
        if ($f['repId'] && ($v = $q('SELECT name FROM btgt_employees WHERE id = ?', $f['repId']))) {
            $out['repId'] = $v;
        }
        if ($f['deliveryId'] && ($v = $q('SELECT name FROM btgt_employees WHERE id = ?', $f['deliveryId']))) {
            $out['deliveryId'] = $v;
        }
        if ($f['customerId'] && ($v = $q('SELECT name FROM btgt_customers WHERE id = ?', $f['customerId']))) {
            $out['customerId'] = $v;
        }
        if ($f['productId'] && ($v = $q('SELECT name FROM btgt_products WHERE id = ?', $f['productId']))) {
            $out['productId'] = $v;
        }
        return $out;
    }

    private static function col(string $header, int $width, ?string $kind = null): array
    {
        return ['header' => $header, 'width' => $width, 'kind' => $kind];
    }

    // ------------------------------------------------------------ reports

    private function summaryReport(): void
    {
        $s = Analytics::summary($this->f);
        $kpi = [self::col('Үзүүлэлт', 36), self::col('Утга', 20, 'amount')];
        $ws = $this->sheet('Ерөнхий', self::TYPES['summary'], $kpi);
        $rows = [
            ['Нийт захиалгын дүн', $s['orderAmount']], ['Хүргэлтийн дүн', $s['deliveredAmount']], ['Буцаалтын дүн', $s['returnAmount']],
            ['Цэвэр борлуулалт', $s['netSales'] ?? 'Баталгаажаагүй'], ['Падааны мөрийн дүн (бүтээгдэхүүнээр)', $s['lineAmount']], ['Нийт падаан', $s['invoices']],
            ['Нийт харилцагч', $s['customers']], ['Нийт бүтээгдэхүүний төрөл', $s['products']], ['Нийт борлуулсан ширхэг', $s['qty']],
            ['Дэлгэрэнгүй татагдсан падаан', $s['detailed']], ['Алдаатай падаан', $s['failed']],
        ];
        foreach ($rows as $r) {
            $this->addRow($ws, [$kpi[0], ['kind' => is_string($r[1]) ? null : 'amount'] + $kpi[1]], $r);
        }
        $tcols = [self::col('Огноо', 14, 'text'), self::col('Падаан', 10, 'int'), self::col('Захиалгын дүн', 18, 'amount'), self::col('Хүргэлтийн дүн', 18, 'amount')];
        $tws = $this->sheet('Өдрөөр', 'Өдөр тутмын борлуулалт', $tcols);
        foreach (Analytics::trend($this->f, 'day') as $t) {
            $this->addRow($tws, $tcols, [$t['key'], $t['invoices'], $t['orderAmount'], $t['deliveredAmount']]);
        }
        $mws = $this->sheet('Сараар', 'Сар тутмын борлуулалт', $tcols);
        foreach (Analytics::trend($this->f, 'month') as $t) {
            $this->addRow($mws, $tcols, [$t['key'], $t['invoices'], $t['orderAmount'], $t['deliveredAmount']]);
        }
        $this->channelReport();
    }

    private function channelReport(): void
    {
        $cols = [self::col('Суваг', 22), self::col('Падаан', 10, 'int'), self::col('Харилцагч', 12, 'int'), self::col('Захиалгын дүн', 18, 'amount'), self::col('Хүргэлтийн дүн', 18, 'amount'),
            self::col('Бүтээгдэхүүний төрөл', 14, 'int'), self::col('Ширхэг', 14, 'qty'), self::col('Мөрийн дүн', 18, 'amount')];
        $ws = $this->sheet('Суваг', self::TYPES['channels'], $cols);
        $rows = Analytics::byChannel($this->f);
        foreach ($rows as $r) {
            $this->addRow($ws, $cols, [$r['name'], $r['invoices'], $r['customers'], $r['orderAmount'], $r['deliveredAmount'], $r['products'], $r['qty'], $r['amount']]);
        }
        $sum = fn ($k) => array_sum(array_column($rows, $k));
        $this->totalRow($ws, ['Нийт', $sum('invoices'), '', $sum('orderAmount'), $sum('deliveredAmount'), '', $sum('qty'), $sum('amount')]);
    }

    private function repReport(): void
    {
        $cols = [self::col('Худалдааны төлөөлөгч', 28), self::col('Хэлтэс', 18), self::col('Суваг (одоогийн)', 16), self::col('Падаан', 10, 'int'), self::col('Харилцагч', 12, 'int'),
            self::col('Захиалгын дүн', 18, 'amount'), self::col('Хүргэлтийн дүн', 18, 'amount'), self::col('Бүтээгдэхүүний төрөл', 14, 'int'), self::col('Ширхэг', 14, 'qty'), self::col('Мөрийн дүн', 18, 'amount')];
        $ws = $this->sheet('ХТ', self::TYPES['reps'], $cols);
        $rows = Analytics::byRep($this->f);
        foreach ($rows as $r) {
            $this->addRow($ws, $cols, [$r['name'], $r['department'] ?? '', $r['channel'] ?? 'Ангилаагүй', $r['invoices'], $r['customers'], $r['orderAmount'], $r['deliveredAmount'], $r['products'], $r['qty'], $r['amount']]);
        }
        $sum = fn ($k) => array_sum(array_column($rows, $k));
        $this->totalRow($ws, ['Нийт', '', '', $sum('invoices'), '', $sum('orderAmount'), $sum('deliveredAmount'), '', $sum('qty'), $sum('amount')]);
    }

    private function productReport(): void
    {
        $channels = Analytics::channelList();
        $cols = [self::col('Код', 14, 'text'), self::col('Бүтээгдэхүүн', 36)];
        foreach ($channels as $ch) {
            $cols[] = self::col($ch['name'] . ' ширхэг', 12, 'qty');
            $cols[] = self::col($ch['name'] . ' дүн', 16, 'amount');
        }
        array_push($cols, self::col('Нийт ширхэг', 14, 'qty'), self::col('Нийт дүн', 18, 'amount'), self::col('Харилцагчийн тоо', 12, 'int'));
        $ws = $this->sheet('Бүтээгдэхүүн', self::TYPES['products'], $cols);
        $qty = 0;
        $amount = 0;
        for ($page = 1; ; $page++) {
            $m = Analytics::productMatrix($this->f, $page, 'amount', self::CHUNK);
            foreach ($m['rows'] as $r) {
                $by = (array) $r['byChannel'];
                $vals = [$r['code'], $r['name']];
                foreach ($channels as $ch) {
                    $vals[] = $by[$ch['id']]['qty'] ?? 0;
                    $vals[] = $by[$ch['id']]['amount'] ?? 0;
                }
                array_push($vals, $r['qty'], $r['amount'], $r['customers']);
                $this->addRow($ws, $cols, $vals);
                $qty += $r['qty'];
                $amount += $r['amount'];
            }
            if ($page >= $m['pages']) {
                break;
            }
        }
        $this->totalRow($ws, ['Нийт', '', ...array_fill(0, count($channels) * 2, ''), $qty, $amount, '']);
    }

    private function customerReport(): void
    {
        $cols = [self::col('Харилцагч', 34), self::col('Код', 14, 'text'), self::col('Хаяг', 36), self::col('Суваг', 16), self::col('Ангиллын эх сурвалж', 16), self::col('Падаан', 10, 'int'),
            self::col('Бүтээгдэхүүний төрөл', 14, 'int'), self::col('Ширхэг', 14, 'qty'), self::col('Мөрийн дүн', 18, 'amount'), self::col('Сүүлд авсан', 14, 'text')];
        $ws = $this->sheet('Харилцагч', self::TYPES['customers'], $cols);
        for ($page = 1; ; $page++) {
            $r = Analytics::byCustomer($this->f, $page, 'amount', self::CHUNK);
            foreach ($r['rows'] as $x) {
                $this->addRow($ws, $cols, [$x['name'], $x['code'], $x['address'], $x['channel'], Classify::SOURCE_LABELS[$x['source']] ?? $x['source'], $x['invoices'], $x['products'], $x['qty'], $x['amount'], $x['lastDate']]);
            }
            if ($page >= $r['pages']) {
                break;
            }
        }
    }

    private function invoiceReport(): void
    {
        $cols = [self::col('Огноо', 12, 'text'), self::col('Падааны дугаар', 16, 'text'), self::col('Ачилт', 12, 'text'), self::col('Салбар', 16), self::col('Харилцагч', 30),
            self::col('Харилцагчийн код', 14, 'text'), self::col('Захиалга авсан ХТ', 22), self::col('Борлуулагч (хүргэлт)', 22), self::col('Суваг', 14), self::col('Ангиллын эх сурвалж', 14),
            self::col('Төлбөр', 12), self::col('Төлөв', 12), self::col('Захиалгын дүн', 16, 'amount'), self::col('Хүргэсэн дүн', 16, 'amount'), self::col('Буцаалт', 14, 'amount'),
            self::col('Падааны дүн', 16, 'amount'), self::col('Падааны ширхэг', 12, 'qty'), self::col('Дэлгэрэнгүй', 12)];
        $ws = $this->sheet('Падаан', self::TYPES['invoices'], $cols);
        for ($page = 1; ; $page++) {
            $r = Analytics::invoiceList($this->f, $page, self::CHUNK);
            foreach ($r['rows'] as $x) {
                $this->addRow($ws, $cols, [$x['orderDate'], $x['invoiceNumber'], $x['shipment'], $x['branch'], $x['customer'], $x['customerCode'], $x['orderTaker'], $x['deliveryPerson'], $x['channel'],
                    Classify::SOURCE_LABELS[$x['source']] ?? $x['source'], $x['paymentMethod'], $x['status'], $x['orderAmount'], $x['deliveredAmount'], $x['returnAmount'], $x['invoiceAmount'], $x['invoiceQty'],
                    $x['detailStatus'] === 'DONE' ? 'Татсан' : ($x['detailStatus'] === 'FAILED' ? 'Алдаатай' : 'Хүлээгдэж буй')]);
            }
            if ($page >= $r['pages']) {
                break;
            }
        }
    }

    private static function chName(array $channels, mixed $id): string
    {
        foreach ($channels as $ch) {
            if ($ch['id'] === $id) {
                return $ch['name'];
            }
        }
        return 'Ангилаагүй';
    }

    private function detailReport(): void
    {
        $cx = Analytics::ctx($this->f);
        [$w, $p] = Analytics::orderWhere($cx, true);
        $channels = Analytics::channelList();
        $cols = [self::col('Огноо', 12, 'text'), self::col('Падааны дугаар', 16, 'text'), self::col('Харилцагч', 30), self::col('Харилцагчийн код', 14, 'text'), self::col('Захиалга авсан ХТ', 22),
            self::col('Борлуулагч (хүргэлт)', 22), self::col('Суваг', 14), self::col('Мөр', 6, 'int'), self::col('Бүтээгдэхүүний код', 14, 'text'), self::col('Баркод', 16, 'text'),
            self::col('Бүтээгдэхүүн', 34), self::col('Савлагаа', 10, 'qty'), self::col('Хайрцаг', 10, 'qty'), self::col('Задгай', 10, 'qty'), self::col('Нийт ширхэг', 12, 'qty'),
            self::col('Нэгжийн үнэ', 14, 'amount'), self::col('Дүн', 16, 'amount')];
        $ws = $this->sheet('Дэлгэрэнгүй', self::TYPES['details'], $cols);
        for ($offset = 0; ; $offset += self::CHUNK) {
            $rows = Db::all("SELECT o.orderDate, o.invoiceNumber, c.name AS customer, c.code AS customerCode, et.name AS orderTaker, ed.name AS deliveryPerson, {$cx['ch']} AS ch,
                    i.lineNo, p.code, p.barcode, p.name, i.packageSize, i.boxQty, i.looseQty, i.totalQty, i.unitPrice, i.lineTotal
                " . Analytics::FROM_ITEMS . " LEFT JOIN btgt_employees et ON et.id = o.orderTakerId LEFT JOIN btgt_employees ed ON ed.id = o.deliveryPersonId
                $w ORDER BY o.orderDate, o.id, i.lineNo LIMIT " . self::CHUNK . " OFFSET $offset", $p);
            foreach ($rows as $r) {
                $this->addRow($ws, $cols, [$r['orderDate'], $r['invoiceNumber'] ?? '', $r['customer'] ?? '', $r['customerCode'] ?? '', $r['orderTaker'] ?? '', $r['deliveryPerson'] ?? '',
                    self::chName($channels, $r['ch']), $r['lineNo'], $r['code'], $r['barcode'] ?? '', $r['name'], $r['packageSize'], $r['boxQty'], $r['looseQty'], $r['totalQty'], $r['unitPrice'], $r['lineTotal']]);
            }
            if (count($rows) < self::CHUNK) {
                break;
            }
        }
    }

    /**
     * Customer × product matrix. Zero means "no recorded purchase in the
     * period" — NOT zero stock.
     */
    private function matrixReport(string $measure): void
    {
        $cx = Analytics::ctx($this->f);
        [$w, $p] = Analytics::orderWhere($cx, true);
        $channels = Analytics::channelList();
        $products = Db::all('SELECT p.id, p.code, p.name, SUM(i.lineTotal) AS amount ' . Analytics::FROM_ITEMS . " $w GROUP BY p.id, p.code, p.name ORDER BY amount DESC, p.code LIMIT " . self::MAX_MATRIX_PRODUCTS, $p);
        usort($products, fn ($a, $b) => strcmp((string) $a['code'], (string) $b['code']));
        $pIndex = [];
        foreach ($products as $i => $pr) {
            $pIndex[$pr['id']] = $i;
        }
        $cols = [self::col('Дугаар', 8, 'int'), self::col('Дэлгүүрийн нэр', 32), self::col('Хаяг', 34), self::col('Дэлгүүрийн код', 14, 'text'),
            self::col('Худалдан авсан бүтээгдэхүүний төрлийн тоо', 16, 'int'), self::col('Борлуулалтын суваг', 16), self::col('Худалдааны төлөөлөгч', 24)];
        foreach ($products as $pr) {
            $cols[] = self::col(mb_substr($pr['code'] . ' ' . $pr['name'], 0, 80), 14, $measure === 'qty' ? 'qty' : 'amount');
        }
        $ws = $this->sheet('Матриц', self::TYPES['matrix'] . ' (' . ($measure === 'qty' ? 'ширхэг' : 'борлуулалтын дүн') . ')', $cols);
        $measureSql = $measure === 'qty' ? 'SUM(i.totalQty)' : 'SUM(i.lineTotal)';
        $n = 0;
        for ($offset = 0; ; $offset += self::CHUNK) {
            $customers = Db::all("SELECT c.id, c.name, c.address, c.code, COUNT(DISTINCT i.productId) AS products, MAX({$cx['ch']}) AS ch, COUNT(DISTINCT {$cx['ch']}) AS chn,
                    MAX(et.name) AS rep, COUNT(DISTINCT o.orderTakerId) AS repn
                " . Analytics::FROM_ITEMS . " LEFT JOIN btgt_employees et ON et.id = o.orderTakerId $w
                GROUP BY c.id, c.name, c.address, c.code ORDER BY c.name, c.id LIMIT " . self::CHUNK . " OFFSET $offset", $p);
            if (!$customers) {
                break;
            }
            $ids = array_values(array_filter(array_column($customers, 'id'), 'is_string'));
            $by = [];
            if ($ids && $products) {
                foreach (Db::all("SELECT o.customerId AS cid, i.productId AS pid, $measureSql AS v " . Analytics::FROM_ITEMS . " $w AND o.customerId IN (" . Db::in($ids) . ') GROUP BY cid, pid', [...$p, ...$ids]) as $cell) {
                    if (!isset($pIndex[$cell['pid']])) {
                        continue;
                    }
                    $by[$cell['cid']] ??= array_fill(0, count($products), 0);
                    $by[$cell['cid']][$pIndex[$cell['pid']]] = Numbers::num($cell['v']);
                }
            }
            foreach ($customers as $r) {
                $n++;
                $repn = Numbers::num($r['repn']);
                $this->addRow($ws, $cols, [
                    $n, $r['name'] ?? 'Тодорхойгүй', $r['address'] ?? '', $r['code'] ?? '', $r['products'],
                    Numbers::num($r['chn']) > 1 ? 'Олон суваг' : self::chName($channels, $r['ch']),
                    $repn > 1 ? ($r['rep'] ?? '') . ' (+' . ($repn - 1) . ')' : ($r['rep'] ?? ''),
                    ...($by[$r['id']] ?? array_fill(0, count($products), 0)),
                ]);
            }
            if (count($customers) < self::CHUNK) {
                break;
            }
        }
        $this->note($ws, '0 = тухайн хугацаанд бүртгэгдсэн худалдан авалт байхгүй (дэлгүүрийн үлдэгдэл биш).', true);
        if (count($products) >= self::MAX_MATRIX_PRODUCTS) {
            $this->note($ws, 'Зөвхөн эхний ' . self::MAX_MATRIX_PRODUCTS . ' бүтээгдэхүүн (дүнгээр). Бүтээгдэхүүнээр шүүж нарийсгана уу.');
        }
    }

    /** Build the workbook into a temp file; the caller streams and deletes it. */
    public static function toFile(string $type, array $f, string $measure = 'qty'): string
    {
        $x = new self($f);
        $s = Analytics::summary($f);
        $active = Db::value("SELECT id FROM btgt_sync_jobs WHERE status IN ('PENDING', 'RUNNING') LIMIT 1");
        $x->completeness = 'Өгөгдлийн бүрэн байдал: ' . $s['completeness'] . '% падааны дэлгэрэнгүй татагдсан' . ($s['failed'] ? ', ' . $s['failed'] . ' алдаатай' : '') . ($active ? ' · Таталт явагдаж байна — тайлан бүрэн биш байж болно' : '');
        $x->filterText = self::filterLines($f, self::names($f));
        match ($type) {
            'summary' => $x->summaryReport(),
            'channels' => $x->channelReport(),
            'reps' => $x->repReport(),
            'products' => $x->productReport(),
            'customers' => $x->customerReport(),
            'invoices' => $x->invoiceReport(),
            'details' => $x->detailReport(),
            default => $x->matrixReport($measure),
        };
        $x->wb->setActiveSheetIndex(0);
        $file = tempnam(sys_get_temp_dir(), 'mixel-xlsx-');
        (new Xlsx($x->wb))->save($file);
        $x->wb->disconnectWorksheets();
        return $file;
    }
}
