<?php
/**
 * Настройки PHP-прокси /api/* на хостинге reg.ru.
 * Скопируйте в proxy-config.php рядом с api-proxy.php и заполните:
 *   - upstream: публичный HTTPS-адрес API на ПК (Tailscale Funnel);
 *   - origin:   публичный origin сайта (для Origin/Referer при проверках CSRF);
 *   - secret:   то же значение, что API_PROXY_SECRET в .env на ПК;
 *   - timeout:  максимальное время ожидания API, секунды.
 *   - cafile:   путь к CA-бандлу для проверки HTTPS-сертификата Funnel
 *               (по умолчанию cacert.pem рядом с api-proxy.php; можно не указывать).
 * proxy-config.php не коммитится и не должен быть доступен как статика —
 * в .htaccess он не должен отдаваться (см. README).
 */
return [
    'upstream' => 'https://vladi.tail2e855a.ts.net',
    'origin' => 'https://dequantlabs.ru',
    'secret' => 'CHANGE_ME_API_PROXY_SECRET',
    'timeout' => 120,
    'cafile' => __DIR__ . '/cacert.pem',
];
