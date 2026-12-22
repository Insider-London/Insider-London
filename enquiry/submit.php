<?php
declare(strict_types=1);

// Plain PHP served by the website's own host. No enquiry content is logged.
const ENQUIRY_MAX_BODY = 12288;
const ENQUIRY_SUBJECTS = [
    'Educational tours', 'Company visits', 'Cultural experiences',
    'Online programmes', 'An existing booking', 'Something else'
];

final class EnquiryFailure extends RuntimeException {
    public function __construct(public int $status, string $reason) {
        parent::__construct($reason);
    }
}

function enquiryEmail(string $value): bool {
    return strlen($value) <= 254 && !preg_match('/[\x00-\x20\x7f,;<>]/', $value)
        && filter_var($value, FILTER_VALIDATE_EMAIL) !== false;
}

function enquirySettings(array $server): array {
    $root = realpath($server['DOCUMENT_ROOT'] ?? '');
    if (!$root || !is_dir($root)) throw new EnquiryFailure(503, 'unavailable');
    $file = dirname($root) . '/insider-enquiry.php';
    $private = @is_file($file) ? require $file : [];
    if (!is_array($private)) throw new EnquiryFailure(503, 'unavailable');
    $setting = static function (string $key, string $default = '') use ($private): string {
        $value = getenv($key);
        return $value !== false ? $value : (string)($private[$key] ?? $default);
    };
    $host = strtolower($server['HTTP_HOST'] ?? '');
    $state = $setting('ENQUIRY_STATE_DIR');
    if ($state === '') throw new EnquiryFailure(503, 'unavailable');
    if ($setting('ENQUIRY_TEST_MODE') === '1') {
        if (PHP_SAPI !== 'cli-server'
            || !preg_match('/^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?$/D', $host)
            || ini_get('sendmail_path') !== '/usr/local/bin/php /opt/preview/capture-enquiry-mail.php') {
            throw new EnquiryFailure(503, 'unavailable');
        }
        return ['mode' => 'test', 'origin' => 'http://' . $host, 'hostname' => 'example.com',
            'sitekey' => '1x00000000000000000000AA', 'secret' => '1x0000000000000000000000000000000AA',
            'to' => 'enquiry-test@example.invalid', 'from' => 'enquiry-test@example.invalid',
            'state' => $state, 'root' => $root];
    }
    $hostname = strtolower($setting('ENQUIRY_HOSTNAME'));
    $sitekey = $setting('TURNSTILE_SITE_KEY');
    $secret = $setting('TURNSTILE_SECRET_KEY');
    $from = $setting('ENQUIRY_FROM', 'website@insiderlondon.com');
    $to = $setting('ENQUIRY_RECIPIENT', 'contact@insiderlondon.com');
    if (!filter_var($hostname, FILTER_VALIDATE_DOMAIN, FILTER_FLAG_HOSTNAME)
        || !in_array($host, [$hostname, $hostname . ':443'], true)
        || !in_array(strtolower((string)($server['HTTPS'] ?? '')), ['on', '1'], true)
        || $secret === '' || $sitekey === '' || preg_match('/^[123]x0{15,}[A-Z]{2}$/iD', $secret)
        || preg_match('/^[123]x0{15,}[A-Z]{2}$/iD', $sitekey)
        || !enquiryEmail($from) || !enquiryEmail($to)) throw new EnquiryFailure(503, 'unavailable');
    return ['mode' => 'live', 'origin' => 'https://' . $hostname, 'hostname' => $hostname,
        'sitekey' => $sitekey, 'secret' => $secret, 'to' => $to, 'from' => $from,
        'state' => $state, 'root' => $root];
}

// Workers share a lock; renaming a complete file keeps the preceding counters intact on interruption.
function enquiryLimit(string $address, array $settings): void {
    $dir = rtrim($settings['state'], '/');
    $parent = realpath(dirname($dir));
    $root = $settings['root'];
    if (!$parent || !str_starts_with($dir, '/') || in_array(basename($dir), ['.', '..', ''], true)
        || is_link($dir) || !filter_var($address, FILTER_VALIDATE_IP)) {
        throw new EnquiryFailure(503, 'unavailable');
    }
    $safe = $parent . '/' . basename($dir);
    if ($safe === $root || str_starts_with($safe, $root . '/')) throw new EnquiryFailure(503, 'unavailable');
    if (!is_dir($safe) && !@mkdir($safe, 0700) && !is_dir($safe)) throw new EnquiryFailure(503, 'unavailable');
    $permissions = fileperms($safe);
    if ($permissions === false || ($permissions & 0077) !== 0) throw new EnquiryFailure(503, 'unavailable');
    $path = $safe . '/requests.json';
    $pending = $safe . '/requests.next';
    $lockPath = $safe . '/requests.lock';
    if (is_link($path) || is_link($pending) || is_link($lockPath)) throw new EnquiryFailure(503, 'unavailable');
    $lock = @fopen($lockPath, 'c+b');
    if (!$lock) throw new EnquiryFailure(503, 'unavailable');
    try {
        if (!flock($lock, LOCK_EX)) throw new EnquiryFailure(503, 'unavailable');
        $raw = is_file($path) ? @file_get_contents($path, false, null, 0, 131073) : '';
        if ($raw === false || strlen($raw) > 131072) throw new EnquiryFailure(503, 'unavailable');
        $items = $raw === '' ? [] : json_decode($raw, true, 8, JSON_THROW_ON_ERROR);
        if (!is_array($items)) throw new EnquiryFailure(503, 'unavailable');
        $now = time();
        foreach ($items as $key => $entry) {
            if (!is_array($entry) || !is_int($entry[0] ?? null) || !is_int($entry[1] ?? null)) {
                throw new EnquiryFailure(503, 'unavailable');
            }
            if ($entry[0] <= $now) unset($items[$key]);
        }
        $key = hash_hmac('sha256', $address, $settings['secret']);
        if (!isset($items[$key]) && count($items) >= 1024) throw new EnquiryFailure(429, 'rate_limited');
        [$until, $count] = $items[$key] ?? [$now + 60, 0];
        if ($count >= 8) throw new EnquiryFailure(429, 'rate_limited');
        $items[$key] = [$until, $count + 1];
        $data = json_encode($items, JSON_THROW_ON_ERROR);
        if (@file_put_contents($pending, $data) !== strlen($data) || !@rename($pending, $path)) {
            throw new EnquiryFailure(503, 'unavailable');
        }
    } finally {
        fclose($lock);
    }
}

// HTML maxlength and JavaScript length count supplementary characters twice.
function enquiryLength(string $s): int {
    return preg_match_all('/./us', $s) + preg_match_all('/[\x{10000}-\x{10ffff}]/u', $s);
}

function enquiryFields(string $body): array {
    if (strlen($body) > ENQUIRY_MAX_BODY) throw new EnquiryFailure(413, 'fields');
    try {
        $values = json_decode($body, true, 8, JSON_THROW_ON_ERROR);
    } catch (JsonException) {
        throw new EnquiryFailure(400, 'fields');
    }
    $required = ['name', 'email', 'subject', 'message', 'website', 'token'];
    if (!is_array($values) || count($values) !== count($required)) throw new EnquiryFailure(400, 'fields');
    foreach ($required as $key) {
        if (!isset($values[$key]) || !is_string($values[$key])) throw new EnquiryFailure(400, 'fields');
    }
    if ($values['website'] !== '' || trim($values['token']) === '' || strlen($values['token']) > 2048) {
        throw new EnquiryFailure(403, 'invalid');
    }
    if (!enquiryEmail($values['email']) || enquiryLength($values['name']) > 100
        || preg_match('/[\x00-\x1f\x7f]/', $values['name'])
        || !in_array($values['subject'], ENQUIRY_SUBJECTS, true)
        || !preg_match('/\S/u', $values['message']) || enquiryLength($values['message']) > 1000
        || preg_match('/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/', $values['message'])) {
        throw new EnquiryFailure(422, 'fields');
    }
    return $values;
}

function enquirySiteverify(string $secret, string $token): array {
    $curl = curl_init('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    curl_setopt_array($curl, [CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 3, CURLOPT_TIMEOUT => 7, CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_POSTFIELDS => http_build_query(['secret' => $secret, 'response' => $token])]);
    $raw = curl_exec($curl);
    $status = curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    if (!is_string($raw) || $status !== 200) throw new EnquiryFailure(503, 'unavailable');
    $verdict = json_decode($raw, true);
    if (!is_array($verdict) || !isset($verdict['success'])) throw new EnquiryFailure(503, 'unavailable');
    return $verdict;
}

function enquiryDeliver(array $values, array $settings, callable $verify, callable $send): void {
    $verdict = $verify($settings['secret'], $values['token']);
    if (($verdict['success'] ?? false) !== true) {
        if (array_intersect($verdict['error-codes'] ?? [], ['internal-error', 'invalid-input-secret', 'missing-input-secret'])) {
            throw new EnquiryFailure(503, 'unavailable');
        }
        throw new EnquiryFailure(403, 'invalid');
    }
    if (($verdict['hostname'] ?? '') !== $settings['hostname']
        || ($settings['mode'] === 'live' && ($verdict['action'] ?? '') !== 'enquiry')) {
        throw new EnquiryFailure(403, 'invalid');
    }
    $name = trim($values['name']);
    $text = 'Subject: ' . $values['subject'] . "\nReply email: " . $values['email'] . "\n";
    if ($name !== '') $text .= 'Name: ' . $name . "\n";
    $text .= "\n" . str_replace(["\r\n", "\r"], "\n", trim($values['message']));
    $headers = ['From' => 'Insider London <' . $settings['from'] . '>', 'Reply-To' => $values['email'],
        'MIME-Version' => '1.0', 'Content-Type' => 'text/plain; charset=UTF-8',
        'Content-Transfer-Encoding' => 'base64'];
    $encoded = chunk_split(base64_encode($text), 76, "\r\n");
    if (!$send($settings['to'], 'Insider London enquiry - ' . $values['subject'], $encoded, $headers)) {
        throw new EnquiryFailure(503, 'delivery');
    }
}

function enquiryRequest(): array {
    $method = $_SERVER['REQUEST_METHOD'] ?? '';
    if (!in_array($method, ['GET', 'POST'], true)) throw new EnquiryFailure(405, 'method');
    if (($_SERVER['QUERY_STRING'] ?? '') !== '') throw new EnquiryFailure(400, 'fields');
    $settings = enquirySettings($_SERVER);
    if ($method === 'GET') return ['ok' => true, 'mode' => $settings['mode'], 'sitekey' => $settings['sitekey']];
    if (($_SERVER['HTTP_ORIGIN'] ?? '') !== $settings['origin']) throw new EnquiryFailure(403, 'invalid');
    if (strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json') {
        throw new EnquiryFailure(415, 'fields');
    }
    if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > ENQUIRY_MAX_BODY) throw new EnquiryFailure(413, 'fields');
    enquiryLimit($_SERVER['REMOTE_ADDR'] ?? '', $settings);
    $body = file_get_contents('php://input', false, null, 0, ENQUIRY_MAX_BODY + 1);
    if ($body === false) throw new EnquiryFailure(400, 'fields');
    $fields = enquiryFields($body);
    enquiryDeliver($fields, $settings, 'enquirySiteverify', static fn (...$args) => @mail(...$args));
    return ['ok' => true, 'mode' => $settings['mode'], 'delivered' => true];
}

if (PHP_SAPI !== 'cli') {
    ini_set('display_errors', '0');
    header('Content-Type: application/json; charset=UTF-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    try {
        $result = enquiryRequest();
    } catch (EnquiryFailure $error) {
        http_response_code($error->status);
        if ($error->status === 405) header('Allow: GET, POST');
        if ($error->status === 429) header('Retry-After: 60');
        $result = ['ok' => false, 'error' => $error->getMessage()];
    } catch (Throwable) {
        http_response_code(503);
        $result = ['ok' => false, 'error' => 'unavailable'];
    }
    echo json_encode($result);
}
