<?php
declare(strict_types=1);
require dirname(__DIR__) . '/enquiry/submit.php';

// Run in the PHP CLI container. Uses an in-memory mail double and a temporary private state directory.
function check(bool $ok, string $message): void {
    if (!$ok) throw new RuntimeException($message);
}
function rejects(int $status, callable $action): void {
    try {
        $action();
    } catch (EnquiryFailure $failure) {
        check($status === $failure->status, 'Unexpected failure status: ' . $failure->status);
        return;
    }
    throw new RuntimeException('Expected rejection ' . $status);
}

$temp = sys_get_temp_dir() . '/enquiry-test-' . bin2hex(random_bytes(8));
mkdir($temp, 0700);
mkdir($temp . '/public', 0700);
try {
    $private = ['ENQUIRY_HOSTNAME' => 'www.example.org', 'TURNSTILE_SITE_KEY' => 'example-public-key',
        'TURNSTILE_SECRET_KEY' => 'example-private-key', 'ENQUIRY_STATE_DIR' => $temp . '/state',
        'ENQUIRY_RECIPIENT' => 'contact@example.org', 'ENQUIRY_FROM' => 'website@example.org'];
    file_put_contents($temp . '/insider-enquiry.php', '<?php return ' . var_export($private, true) . ';');
    $server = ['DOCUMENT_ROOT' => $temp . '/public', 'HTTP_HOST' => 'www.example.org', 'HTTPS' => 'on'];
    $settings = enquirySettings($server);
    check($settings['mode'] === 'live' && $settings['to'] === 'contact@example.org', 'Private mail config');
    rejects(503, fn () => enquirySettings(array_merge($server, ['HTTP_HOST' => 'another.example.org'])));
    rejects(503, fn () => enquirySettings(array_merge($server, ['HTTPS' => 'off'])));
    putenv('TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA');
    rejects(503, fn () => enquirySettings($server));
    putenv('TURNSTILE_SECRET_KEY');
    putenv("ENQUIRY_RECIPIENT=owner@example.org\r\nBcc: second@example.org");
    rejects(503, fn () => enquirySettings($server));
    putenv('ENQUIRY_RECIPIENT');
    putenv('ENQUIRY_TEST_MODE=1');
    rejects(503, fn () => enquirySettings($server));
    putenv('ENQUIRY_TEST_MODE');
    echo "Live configuration: host, TLS, private settings, fixed recipient and dummy-key rejection passed.\n";

    $post = ['name' => 'Zoë', 'email' => 'test@example.org', 'subject' => 'Company visits',
        'message' => "A group visit\nfor 15 students.", 'website' => '', 'token' => 'synthetic-test'];
    $parse = fn (array $value): array => enquiryFields(json_encode($value, JSON_THROW_ON_ERROR));
    check($parse($post) === $post, 'Valid values');
    check($parse(array_merge($post, ['name' => '']))['name'] === '', 'Optional name');
    check(enquiryLength(str_repeat('😀', 500)) === 1000, 'UTF-16 units');
    $parse(array_merge($post, ['message' => str_repeat('😀', 500)]));
    rejects(422, fn () => $parse(array_merge($post, ['message' => str_repeat('😀', 500) . 'a'])));
    rejects(422, fn () => $parse(array_merge($post, ['message' => " \t\n "])));
    rejects(422, fn () => $parse(array_merge($post, ['name' => str_repeat('x', 101)])));
    rejects(422, fn () => $parse(array_merge($post, ['subject' => "Company visits\r\nBcc: another@example.org"])));
    rejects(422, fn () => $parse(array_merge($post, ['name' => "Name\nNew-line"])));
    rejects(422, fn () => $parse(array_merge($post, ['email' => "one@example.org\r\nBcc: two@example.org"])));
    rejects(422, fn () => $parse(array_merge($post, ['email' => 'one@example.org,two@example.org'])));
    rejects(400, fn () => $parse(array_merge($post, ['to' => 'someone@example.org'])));
    rejects(403, fn () => $parse(array_merge($post, ['website' => 'filled'])));
    rejects(403, fn () => $parse(array_merge($post, ['token' => ''])));
    rejects(400, fn () => enquiryFields('{'));
    rejects(413, fn () => enquiryFields(str_repeat(' ', ENQUIRY_MAX_BODY + 1)));
    echo "Input validation: character limits, allowed subjects, honeypot and mail-header checks passed.\n";

    $verdict = ['success' => true, 'hostname' => 'www.example.org', 'action' => 'enquiry'];
    $verify = static fn () => $verdict;
    $mail = [];
    $accept = function (...$args) use (&$mail): bool { $mail[] = $args; return true; };
    enquiryDeliver($post, $settings, $verify, $accept);
    [$recipient, $subject, $body, $headers] = $mail[0];
    check($recipient === 'contact@example.org' && $headers['From'] === 'Insider London <website@example.org>'
        && $headers['Reply-To'] === 'test@example.org', 'Trusted envelope');
    check($subject === 'Insider London enquiry - Company visits', 'Subject allowlist');
    $decoded = base64_decode($body, true);
    check(str_contains($decoded, $post['message']) && str_contains($decoded, $post['name']), 'UTF-8 message body');
    check(!str_contains($decoded, $post['token']), 'Token excluded from mail');
    $never = static function (): never { throw new RuntimeException('Unexpected mail call'); };
    foreach ([
        ['success' => false, 'error-codes' => ['timeout-or-duplicate']],
        array_merge($verdict, ['hostname' => 'wrong.example.org']),
        array_merge($verdict, ['action' => 'another']),
    ] as $invalid) {
        rejects(403, fn () => enquiryDeliver($post, $settings, fn () => $invalid, $never));
    }
    rejects(503, fn () => enquiryDeliver($post, $settings,
        fn () => ['success' => false, 'error-codes' => ['internal-error']], $never));
    rejects(503, fn () => enquiryDeliver($post, $settings, fn () => throw new EnquiryFailure(503, 'unavailable'), $never));
    rejects(503, fn () => enquiryDeliver($post, $settings, $verify, fn () => false));
    check(count($mail) === 1, 'Only accepted messages reached the test transport');
    echo "Delivery: correct fields, host/action/token checks, provider outage and transport refusal passed.\n";

    rejects(503, fn () => enquiryLimit('192.0.2.1', array_merge($settings, ['state' => $temp . '/public/state'])));
    check(!is_dir($temp . '/public/state'), 'No web-exposed state directory created');
    for ($i = 0; $i < 8; $i++) enquiryLimit('192.0.2.1', $settings);
    rejects(429, fn () => enquiryLimit('192.0.2.1', $settings));
    enquiryLimit('192.0.2.2', $settings);
    $file = $temp . '/state/requests.json';
    $raw = file_get_contents($file);
    check(!str_contains($raw, '192.0.2.') && !str_contains($raw, $post['email']), 'Private counters only');
    $items = json_decode($raw, true);
    foreach ($items as $key => $entry) $items[$key] = [time() - 10, 8];
    file_put_contents($file, json_encode($items));
    // A process interrupted before rename can leave a partial staging file; it must not corrupt state.
    file_put_contents($temp . '/state/requests.next', '{');
    enquiryLimit('192.0.2.1', $settings);
    check(count(json_decode(file_get_contents($file), true)) === 1, 'Expired counters removed');
    check(!file_exists($temp . '/state/requests.next'), 'Incomplete staging write was replaced');
    echo "Rate limiting: per-client cap, expiry, no raw IP/data, private storage checks passed.\n";
} finally {
    if (is_file($temp . '/state/requests.json')) unlink($temp . '/state/requests.json');
    if (is_file($temp . '/state/requests.next')) unlink($temp . '/state/requests.next');
    if (is_file($temp . '/state/requests.lock')) unlink($temp . '/state/requests.lock');
    if (is_dir($temp . '/state')) rmdir($temp . '/state');
    unlink($temp . '/insider-enquiry.php');
    rmdir($temp . '/public');
    rmdir($temp);
}
