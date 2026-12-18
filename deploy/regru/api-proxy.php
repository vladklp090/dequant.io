<?php
/**
 * PHP-прокси /api/* с хостинга reg.ru (dequantlabs.ru) на API, работающее на
 * домашнем ПК владельца через Tailscale Funnel.
 *
 * Зачем: браузер общается только с dequantlabs.ru (same-origin). Это снимает
 * CORS и блокировку доступа к локальной сети, а также позволяет работать
 * cookie-сессиям входа/избранного, когда OIDC настроен.
 *
 * Файл не содержит секретов: настройки лежат в proxy-config.php рядом
 * (создаётся при выкладке из proxy-config.example.php).
 */
declare(strict_types=1);

header('X-Content-Type-Options: nosniff');

function proxy_json_error(int $status, string $code, string $message): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode(['error' => ['code' => $code, 'message' => $message]], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

$configFile = __DIR__ . '/proxy-config.php';
if (!is_file($configFile)) {
    proxy_json_error(503, 'proxy_not_configured', 'API-прокси не настроен: отсутствует proxy-config.php.');
}
$config = require $configFile;
if (!is_array($config)) {
    proxy_json_error(503, 'proxy_not_configured', 'API-прокси настроен некорректно.');
}

$upstream = rtrim((string) ($config['upstream'] ?? ''), '/');
$origin = rtrim((string) ($config['origin'] ?? ''), '/');
$secret = (string) ($config['secret'] ?? '');
$timeout = max(5, min(180, (int) ($config['timeout'] ?? 120)));
$cafile = (string) ($config['cafile'] ?? (__DIR__ . '/cacert.pem'));
if ($cafile !== '' && !is_file($cafile)) {
    $cafile = '';
}

if ($upstream === '' || !preg_match('#^https?://#i', $upstream)) {
    proxy_json_error(503, 'proxy_not_configured', 'В proxy-config.php не указан upstream.');
}
if ($origin === '') {
    $origin = 'https://' . (string) ($_SERVER['HTTP_HOST'] ?? 'dequantlabs.ru');
}

$uri = (string) ($_SERVER['REQUEST_URI'] ?? '/');
if (!str_starts_with($uri, '/api/')) {
    proxy_json_error(404, 'not_found', 'Прокси обслуживает только /api/*.');
}
if (!function_exists('curl_init')) {
    proxy_json_error(500, 'proxy_curl_missing', 'На хостинге недоступно расширение PHP cURL.');
}

$method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
$allowedMethods = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
if (!in_array($method, $allowedMethods, true)) {
    proxy_json_error(405, 'method_not_allowed', 'Метод не поддерживается прокси.');
}

$body = file_get_contents('php://input');
if ($body === false) {
    $body = '';
}

@set_time_limit($timeout + 20);

$forwardHeaders = [
    'CONTENT_TYPE' => 'Content-Type',
    'HTTP_ACCEPT' => 'Accept',
    'HTTP_COOKIE' => 'Cookie',
    'HTTP_AUTHORIZATION' => 'Authorization',
    'HTTP_USER_AGENT' => 'User-Agent',
    'HTTP_ACCEPT_LANGUAGE' => 'Accept-Language',
];
$headers = ['Expect:', 'Accept-Encoding: identity'];
foreach ($forwardHeaders as $serverKey => $headerName) {
    $value = (string) ($_SERVER[$serverKey] ?? '');
    if ($value !== '') {
        $headers[] = $headerName . ': ' . str_replace(["\r", "\n"], ' ', $value);
    }
}

$remoteAddr = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
if (filter_var($remoteAddr, FILTER_VALIDATE_IP) === false) {
    $remoteAddr = '0.0.0.0';
}
$headers[] = 'X-Forwarded-For: ' . $remoteAddr;
$headers[] = 'X-Forwarded-Proto: ' . ((!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http');
$headers[] = 'X-Forwarded-Host: ' . (string) ($_SERVER['HTTP_HOST'] ?? 'dequantlabs.ru');
$headers[] = 'Origin: ' . $origin;
$requestPath = (string) parse_url($uri, PHP_URL_PATH);
$headers[] = 'Referer: ' . $origin . $requestPath;
if ($secret !== '') {
    $headers[] = 'X-Dequant-Proxy-Secret: ' . $secret;
}

$target = $upstream . $uri;
$ch = curl_init($target);
if ($ch === false) {
    proxy_json_error(500, 'proxy_curl_failed', 'Не удалось инициализировать cURL.');
}

$responseHeaders = [];
$status = 0;
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HEADER => false,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_CONNECTTIMEOUT => 10,
    CURLOPT_TIMEOUT => $timeout,
    CURLOPT_HTTPHEADER => $headers,
    CURLOPT_SSL_VERIFYPEER => true,
    CURLOPT_SSL_VERIFYHOST => 2,
    CURLOPT_CUSTOMREQUEST => $method,
    CURLOPT_HEADERFUNCTION => function ($curl, string $line) use (&$responseHeaders, &$status): int {
        $trimmed = trim($line);
        if ($trimmed === '') {
            return strlen($line);
        }
        if (preg_match('#^HTTP/\S+\s+(\d{3})#i', $trimmed, $matches)) {
            $code = (int) $matches[1];
            if ($code >= 100 && $code < 200) {
                return strlen($line);
            }
            $status = $code;
            $responseHeaders = [];
            return strlen($line);
        }
        $colon = strpos($trimmed, ':');
        if ($colon !== false) {
            $responseHeaders[] = [trim(substr($trimmed, 0, $colon)), trim(substr($trimmed, $colon + 1))];
        }
        return strlen($line);
    },
]);
if ($cafile !== '') {
    curl_setopt($ch, CURLOPT_CAINFO, $cafile);
}

if ($method === 'HEAD') {
    curl_setopt($ch, CURLOPT_NOBODY, true);
} elseif (in_array($method, ['POST', 'PUT', 'PATCH', 'DELETE'], true) || $body !== '') {
    curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
}

$responseBody = curl_exec($ch);
$curlErrno = curl_errno($ch);
$curlError = curl_error($ch);
if ($status === 0) {
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
}
curl_close($ch);

if ($responseBody === false || $status === 0) {
    error_log('[dequant-proxy] upstream error: ' . $curlErrno . ' ' . $curlError . ' ' . $method . ' ' . $requestPath);
    if ($curlErrno === CURLE_OPERATION_TIMEDOUT) {
        proxy_json_error(504, 'proxy_upstream_timeout', 'API на ПК не ответил вовремя. Попробуйте ещё раз или откройте справочный расчёт.');
    }
    proxy_json_error(502, 'proxy_upstream_unreachable', 'API на ПК недоступен. Проверьте, что ПК включён, Tailscale Funnel запущен и сервер на порту 3030 работает.');
}

$allowedResponseHeaders = [
    'content-type', 'content-disposition', 'location', 'set-cookie', 'cache-control',
    'retry-after', 'allow', 'www-authenticate', 'x-content-type-options', 'referrer-policy',
    'vary', 'x-request-id',
];
http_response_code($status);
foreach ($responseHeaders as [$name, $value]) {
    if (!in_array(strtolower($name), $allowedResponseHeaders, true)) {
        continue;
    }
    header($name . ': ' . str_replace(["\r", "\n"], '', $value), false);
}
if ($method !== 'HEAD') {
    echo $responseBody;
}
exit;
