<?php
/**
 * Konfigurasi tambahan phpMyAdmin untuk reverse proxy (Cloudflare Tunnel).
 * Mengaktifkan deteksi HTTPS dari header X-Forwarded-Proto agar tidak terjadi
 * error CSRF / Token mismatch atau redirect ke HTTP.
 */
if (
    isset($_SERVER['HTTP_X_FORWARDED_PROTO']) &&
    $_SERVER['HTTP_X_FORWARDED_PROTO'] === 'https'
) {
    $_SERVER['HTTPS'] = 'on';
    $_SERVER['SERVER_PORT'] = 443;

    if (empty($cfg['PmaAbsoluteUri']) && !empty($_SERVER['HTTP_HOST'])) {
        $cfg['PmaAbsoluteUri'] = 'https://' . $_SERVER['HTTP_HOST'] . '/';
    }
}
